import { spawnSync } from "node:child_process";
import { DocumentExtractionStatus } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Page numbers an AI writes are not checked by anyone, so a bracket that is
// only a page is left out where a reply is shown. No AI is called here.

vi.mock("@/src/lib/config/env", () => ({
  env: { geminiApiKey: "gemini-test", groqApiKey: "groq-test", openrouterApiKey: "openrouter-test", openrouterChatModel: "test/model:free" },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/server/auth/session", () => ({ getOptionalOnboardedAppUser: vi.fn() }));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
vi.mock("@/src/features/usage/server/gemini-limit", async () => (await import("./support/open-gemini")).openGeminiLimit);
vi.mock("@/src/features/usage/server/meter", () => ({ recordProviderUsage: vi.fn(), isUsageLimitError: () => false }));

import { segmentResearchChatCitations } from "@/src/features/research/domain/chat-citations";
import { formatFlagsReport } from "@/src/features/research/domain/flags-report.mjs";
import { streamStudyPartnerReply } from "@/src/features/study-partner/server/chain";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import { pagesInText, removeUncheckedPages } from "@/src/lib/ai/unchecked-pages";

const strip = (text: string, allowed: readonly string[] = []) => removeUncheckedPages(text, allowed);
const streaming = (text: string, allowed: readonly string[] = []) => removeUncheckedPages(text, allowed, { streaming: true });

describe("removeUncheckedPages", () => {
  it.each([
    "(p. 12)", "(pp. 3-5)", "(page 12)", "(pages 3–5)", "[p. 12]", "(PDF p. 6)",
    "(PDF page 6)", "[PDF p. 6]", "(PDF pp. 6-7)", "(pdf P. 6)", "(PAGE 6)", "(p.12)", "(p 12)",
    "(pp. 6, 9)", "(pp. 6 and 9)", "(p. 6; p. 9)", "(pages 3 to 5)", "( p. 12 )", "(p.\u00a012)",
    "(pg. 12)", "(pg 12)", "[Pg. 12]", "(pgs. 3-5)", "(PDF pg. 6)", "(pgs. 3-pg. 5)",
  ])("removes %s with the space before it", (bracket) => {
    expect(strip(`Sleep fell ${bracket}.`)).toBe("Sleep fell.");
    expect(strip(`Sleep fell\t ${bracket} at night.`)).toBe("Sleep fell at night.");
  });

  it.each([
    "It was significant (p < 0.05).",
    "It was significant (p = 0.03).",
    "See (pp. 12-15 of the appendix).",
    "See (p. 12, Table 3).",
    "As found (Cruz, 2021, p. 4).",
    "The tumour protein (p53) rose.",
    "One participant agreed (P3).",
    "As she put it (p. 4, 2021).",
    "As she put it (pg. 4, 2021).",
    "It weighed little (12 pg) and (pg = 3).",
    "Read on page 12 of the paper.",
    "Use `get(p. 12)` here.",
    "Use ``a ` (p. 12)`` here.",
    "```\nprint(p. 12)\n[p. 3]\n```",
    "- step\n\n  ~~~python\n  x = f(page 2)\n  ~~~",
    "```js\nconst a = items[p. 1]",
    "The area is $f(p 2) + 1$ here.",
    "$$\nP(page 2) = 1\n$$",
    "Then \\(f(p 2)\\) and \\[g(p 3)\\] hold.",
    "See [p. 12](https://example.com/a).",
    "See [the table (p. 3)](https://example.com/a)",
    "[p. 12]: https://example.com/a",
    "Cited [S1.2] and [@s1#f1] and [S1, p. 12].",
    "An odd (p. 12] stays.",
  ])("leaves %j alone", (text) => {
    expect(strip(text)).toBe(text);
    expect(streaming(text)).toBe(text);
  });

  it("removes a page next to code and formulas, not inside them", () => {
    expect(strip("`a` (p. 1) and $x$ (p. 2), costing $5 (p. 3) or $10.")).toBe("`a` and $x$, costing $5 or $10.");
    expect(strip("A lone ` mark (p. 4).")).toBe("A lone ` mark.");
    expect(strip("```\ncode\n```\nAfter (p. 1).")).toBe("```\ncode\n```\nAfter.");
  });

  it("keeps lists, tables and line breaks", () => {
    expect(strip("- One (p. 1)\n- (p. 2) Two\n\n  1. Three (p. 3)\n\n  (p. 4) Four  \nFive\n\n| A | B |\n| - | - |\n| x (p. 5) | (p. 6) |"))
      .toBe("- One\n- Two\n\n  1. Three\n\n  Four  \nFive\n\n| A | B |\n| - | - |\n| x | |");
    expect(strip("(p. 1) Start.\nEnd\n(p. 2)\nNext")).toBe("Start.\nEnd\n\nNext");
    expect(strip("Bold **(p. 1)** and *(p. 2)* here.")).toBe("Bold and here.");
    expect(strip("Both (p. 1) (p. 2).")).toBe("Both.");
  });

  it("keeps a page the student wrote, only when they wrote every page in the bracket", () => {
    const allowed = pagesInText("What is on p. 12 and pages 3-5? (PDF p. 6) too, page 20 and pp. 30, 31.");
    expect(allowed).toEqual(["12", "3", "4", "5", "6", "20", "30", "31"]);
    for (const kept of ["(p. 12)", "(page 4)", "(pp. 3-5)", "(pages 4–6)", "(PDF p. 6)", "(pp. 30 and 31)"]) {
      expect(strip(`It does ${kept}.`, allowed)).toBe(`It does ${kept}.`);
    }
    for (const removed of ["(p. 13)", "(pp. 3-7)", "(pp. 12, 13)", "(pp. 11-12)"]) {
      expect(strip(`It does ${removed}.`, allowed)).toBe("It does.");
    }
    expect(pagesInText("See pg. 12, pgs. 3-5 and pgs 8-pg. 9.")).toEqual(["12", "3", "4", "5", "8", "9"]);
    expect(strip("It does (pg. 12) and (pg. 13).", ["12"])).toBe("It does (pg. 12) and.");
    expect(pagesInText("Is p < 0.05 with 12 pages of p53?")).toEqual([]);
  });

  it("holds back a bracket still being written, only while streaming", () => {
    const full = "Sleep fell (PDF pp. 6-7, 9 and 11) at night.";
    for (let end = 1; end <= full.length; end += 1) {
      const shown = streaming(full.slice(0, end));
      expect(shown, full.slice(0, end)).not.toMatch(/[([]/);
      expect("Sleep fell at night.".startsWith(shown.trimEnd()), shown).toBe(true);
    }
    for (const partial of ["(", "(p", "(p.", "(p. ", "(p. 1", "(pag", "[PDF p", "(pp. 3-", "(pg", "(pg.", "(pgs. 3", "(PDF pgs", "(p. 3, pg", "(pp. 3 and pgs."]) {
      expect(streaming(`Sleep fell ${partial}`)).toBe("Sleep fell");
      expect(strip(`Sleep fell ${partial}`)).toBe(`Sleep fell ${partial}`);
    }
  });

  it("holds back a long list of pages to its end", () => {
    const list = "(pp. " + Array.from({ length: 36 }, (_, index) => 101 + index).join(", ") + ")";
    expect(list.length).toBeGreaterThan(180);
    for (let end = 1; end <= list.length; end += 1) {
      expect(streaming("Sleep fell " + list.slice(0, end)), list.slice(0, end)).toBe("Sleep fell");
    }
  });

  it("releases an unclosed bracket as soon as it cannot be a page", () => {
    for (const text of [
      "Sleep fell (particularly", "Sleep fell (p < 0.0", "Sleep fell (p. 12, Table", "Sleep fell (pp. 12-15 of",
      "Sleep fell (p. 1\nand more", "Use `f(p. 1", "Sleep [S1", "A [link (p",
    ]) {
      const shown = streaming(text);
      expect(shown).toBe(text === "A [link (p" ? "A [link" : text);
    }
  });

  it("stays quick on a long reply full of unclosed brackets and marks", () => {
    const nasty = ["(p. 1 ", "[pages 2, ", "(p. 1,", "` ", "$ ", "\\( ", "**", "(     ", "(p.      1     "]
      .map((part) => part.repeat(4000)).join("\n\n") + "(p. 1" + " ".repeat(50_000) + "(p. 2)" + " ".repeat(50_000);
    const started = performance.now();
    streaming(nasty);
    streaming(nasty + " x (p.");
    strip(nasty);
    pagesInText(nasty);
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it("leaves the app's own chips as they were", () => {
    const text = "Sleep fell [S1.2] (p. 4). Stress rose [@b#f9] [S1, p. 12].";
    const chips = (value: string) => segmentResearchChatCitations(value, ["a", "b"]).filter((part) => part.kind === "citation");
    expect(chips(strip(text))).toEqual(chips(text));
    expect(strip(text)).toBe("Sleep fell [S1.2]. Stress rose [@b#f9] [S1, p. 12].");
  });
});

describe("the flag report", () => {
  const flag = {
    id: "f1", userId: "u1", reason: "OTHER", note: null, question: "What is on page 3?",
    replyText: "Sleep fell (p. 3) and rose (p. 9).", sourceIds: [], provider: "GROQ", model: "m",
    createdAt: new Date("2026-12-10T09:00:00Z"),
  };

  it("shows the reply without the pages the student did not write, and changes nothing stored", () => {
    const stored = { ...flag };
    expect(formatFlagsReport({ flags: [stored], sources: [], days: 30 })).toContain("Reply: Sleep fell (p. 3) and rose.");
    expect(stored).toEqual(flag);
  });

  it("loads under bare node, as the script runs it", () => {
    const run = spawnSync(process.execPath, ["--no-experimental-strip-types", "--input-type=module", "-e",
      "await import('./src/features/research/domain/flags-report.mjs'); console.log('loaded')"], { encoding: "utf8" });
    expect(run.stdout.trim()).toBe("loaded");
  });
});

describe("what every provider is told", () => {
  const RULE = "Never give page numbers. The app can't check them.";
  const sent: Array<{ url: string; prompt: string }> = [];
  const document: AiDocumentContext = {
    title: "Paper", notes: "Sleep fell.", hasPdfSource: false,
    extractionStatus: DocumentExtractionStatus.READY, extractedText: "",
  };

  beforeEach(() => {
    sent.length = 0;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      sent.push({
        url: String(url),
        prompt: body.contents ? body.contents[0].parts[0].text : body.messages.map((entry: { content: string }) => entry.content).join("\n"),
      });
      return Response.json({ error: { message: "Service Unavailable" } }, { status: 503 });
    }));
  });

  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  async function ask(extra: Partial<Parameters<typeof streamStudyPartnerReply>[0]>) {
    await expect((async () => {
      for await (const event of streamStudyPartnerReply({ message: "Question", history: [], ...extra })) void event;
    })()).rejects.toThrow();
    // Gemini, Groq and OpenRouter.
    expect(new Set(sent.map((request) => new URL(request.url).host)).size).toBe(3);
    return sent.map((request) => request.prompt.split(RULE).length - 1);
  }

  it.each([
    ["with a document", { document }],
    ["without one", {}],
    ["in the small window", { navigation: "Pages:\n- Library" }],
    ["strictly grounded", { document, grounding: "strict" as const }],
  ])("says it once %s", async (_name, extra) => {
    expect(new Set(await ask(extra))).toEqual(new Set([1]));
  });

  it("does not add it to project chat, whose own rule already forbids pages", async () => {
    expect(new Set(await ask({ document: { ...document, hasOwnRules: true }, skipReformat: true }))).toEqual(new Set([0]));
  });
});
