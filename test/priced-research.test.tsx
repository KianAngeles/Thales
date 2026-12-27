// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every research run shows its price first, on the tab the student presses it
// from. Papers and section drafting have their own files.

const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not found"); },
  redirect: vi.fn(),
  useRouter: () => ({ refresh, push: vi.fn() }),
  usePathname: () => "/research/p1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/src/lib/config/env", () => ({ env: { geminiApiKey: "fixture" }, isProduction: false }));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/lib/db/client", async () => ({ prisma: (await import("./support/priced-research")).prisma }));
vi.mock("@/src/server/auth/session", () => ({ requireOnboardedAppUser: async () => ({ id: "owner", timeZone: "UTC" }) }));
vi.mock("@/src/server/progress", async () => ({ recordProgressEvent: (await import("./support/priced-research")).recordProgress }));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: async () => ({ preferredProvider: "GEMINI", researchDraftMode: "up_to_draft", askAboutSelection: false }),
}));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
vi.mock("@/src/features/usage/server/period", async () => (await import("./support/priced-research")).period);
vi.mock("@/src/features/research/ui/project-workspace", () => ({
  ProjectWorkspace: ({ context }: { context: { content: Record<string, ReactNode> } }) => (
    <>{Object.entries(context.content).map(([tab, content]) => <div key={tab} data-testid={tab}>{content}</div>)}</>
  ),
}));

import ResearchProjectPage from "@/app/(app)/research/[projectId]/page";
import { critiqueSectionAction } from "@/src/features/research/actions/critique";
import { generateBriefsAction, regenerateBriefAction } from "@/src/features/research/actions/outline";
import { runQuestionCoachAction } from "@/src/features/research/actions/question";
import { generateProjectReviewAction } from "@/src/features/research/actions/review";
import { generateSynthesisAction } from "@/src/features/research/actions/synthesis";
import { saveSectionTextAction } from "@/src/features/research/actions/section-text";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";
import { UsageProvider } from "@/src/features/usage/ui/usage-context";
import { answers, ledger, provider, recordProgress, resetPricedResearch, rows, save } from "./support/priced-research";

vi.mock("@/src/features/research/actions/section-text", () => ({ saveSectionTextAction: vi.fn() }));

const CHANGED = "The price changed. Check it and try again.";

type Outcome = { message?: string; quote?: number };
type Run = {
  tab: string;
  label: string;
  action: (state: never, data: FormData) => Promise<unknown>;
  fields: Record<string, string>;
  answer: unknown;
  /** Presses what opens the dialog, when the spending button is in one. */
  open?: string;
};

const RUNS: Record<string, Run> = {
  "question coach": { tab: "question", label: "Ask again", open: "Interrogate my topic", action: runQuestionCoachAction, fields: { projectId: "p1", topic: "Sleep and grades" }, answer: answers.coach },
  synthesis: { tab: "synthesis", label: "Regenerate", open: "Regenerate", action: generateSynthesisAction, fields: { projectId: "p1" }, answer: answers.synthesis },
  "all briefs": { tab: "outline", label: "Write 2 briefs", action: generateBriefsAction, fields: { projectId: "p1" }, answer: answers.briefs },
  "a chapter's brief": { tab: "outline", label: "Write this brief", action: regenerateBriefAction, fields: { projectId: "p1", sectionId: "chap1" }, answer: answers.briefs },
  "a part's brief": { tab: "outline", label: "Write this brief", action: regenerateBriefAction, fields: { projectId: "p1", sectionId: "part1" }, answer: answers.briefs },
  critique: { tab: "draft", label: "Run critique", action: critiqueSectionAction, fields: { projectId: "p1", sectionId: "part1", expectedText: "Sleep might help recall." }, answer: answers.critique },
  "AI review": { tab: "review", label: "Run AI review", action: generateProjectReviewAction, fields: { projectId: "p1" }, answer: answers.review },
};
const every = Object.keys(RUNS);
const saving = every.filter((name) => name !== "critique");

async function page(panel: string, remainingCredits = 900) {
  ledger.remaining = remainingCredits;
  const content = await ResearchProjectPage({
    params: Promise.resolve({ projectId: "p1" }),
    searchParams: Promise.resolve({ panel, ...(panel === "draft" ? { section: "part1" } : {}) }),
  });

  return <UsageProvider initialUsage={{ remainingCredits } as UsageSnapshot}>{content}</UsageProvider>;
}

/** The button that spends, on the tab as the server sends it. */
async function button(name: string, remainingCredits?: number) {
  const { tab, label, open, fields } = RUNS[name];
  render(await page(tab, remainingCredits));
  const panel = screen.getByTestId(tab);
  if (open) fireEvent.click(within(panel).getByRole("button", { name: open }));

  return within(panel).getAllByRole<HTMLButtonElement>("button", { name: new RegExp(`^${label}`) })
    .filter((entry) => !open || entry.closest('[role="dialog"]'))
    .find((entry) => !fields.sectionId || !entry.form || new FormData(entry.form).get("sectionId") === fields.sectionId)!;
}

const shown = (entry: HTMLButtonElement) => Number(/ · up to ([\d,]+) credits?$/.exec(entry.textContent ?? "")?.[1]?.replace(",", "") ?? NaN);

async function press(name: string, quotedCredits?: string, extra: Record<string, string> = {}): Promise<Outcome> {
  const { action, fields, answer } = RUNS[name];
  provider.answer = answer;
  const data = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...extra })) data.set(key, value);
  if (quotedCredits !== undefined) data.set("quotedCredits", quotedCredits);
  if (name === "AI review") data.set("revision", await revision());

  return await action({} as never, data) as Outcome;
}

async function revision() {
  const { container, unmount } = render(await page("review"));
  const value = container.querySelector<HTMLInputElement>('input[name="revision"]')!.value;
  unmount();
  return value;
}

/** The server's own price, from its answer to a shown price of 0. */
const serverPrice = async (name: string) => (await press(name, "0")).quote!;

function expectNothingRan() {
  expect(provider.fetch).not.toHaveBeenCalled();
  expect(ledger.reserve).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  resetPricedResearch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("what the server does with the price that was shown", () => {
  it.each(every)("%s: runs nothing without one, or with a made-up one", async (name) => {
    for (const quote of [undefined, "", "-5", "1e9x", "0"]) {
      const answer = await press(name, quote);
      expect(answer.message).toBe(CHANGED);
      expect(answer.quote).toBeGreaterThan(0);
    }
    expectNothingRan();
  });

  it.each(every)("%s: runs nothing below the price, and holds the price at it", async (name) => {
    const price = await serverPrice(name);
    expect(await press(name, String(price - 1))).toMatchObject({ message: CHANGED, quote: price });
    expectNothingRan();

    expect((await press(name, String(price))).message).toBeUndefined();
    expect(ledger.reserve).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ estimatedCredits: price }));
  });

  it.each(every)("%s: never charges more than the price", async (name) => {
    const price = await serverPrice(name);
    provider.inputTokens = 900_000;
    await press(name, "999999");

    expect(ledger.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ actualCredits: price, chargedCredits: price, inputTokens: 900_000 }),
    );
  });

  it.each(every)("%s: costs 0 when the answer can't be used, and counts its Gemini requests", async (name) => {
    const price = await serverPrice(name);
    RUNS.unusable = { ...RUNS[name], answer: { nothing: true } };
    const data: Record<string, string> = name === "AI review" ? { revision: await revision() } : {};

    expect((await press("unusable", String(price), data)).message).toBeTruthy();
    const settled = ledger.settle.mock.calls[0]![0];
    expect(settled).toMatchObject({ actualCredits: 0, chargedCredits: 0 });
    expect(settled.geminiCalls).toBeGreaterThan(0);
    expect(save).not.toHaveBeenCalled();
  });

  it.each(saving)("%s: costs 0 when the result can't be saved", async (name) => {
    save.mockImplementation(async () => { throw new Error("database down"); });
    await press(name, "999999");

    expect(ledger.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ actualCredits: 0, chargedCredits: 0, geminiCalls: 1 }),
    );
  });

  it.each(["a chapter's brief", "a part's brief", "all briefs"])("%s: costs 0 when the outline is gone by the time it saves", async (name) => {
    save.mockImplementation(async () => ({ count: 0 }));

    expect((await press(name, "999999")).message).toBeTruthy();
    expect(ledger.settle.mock.calls[0]![0]).toMatchObject({ actualCredits: 0, chargedCredits: 0 });
  });

  it("still shows the coach's answer when it couldn't be kept", async () => {
    save.mockImplementation(async () => { throw new Error("database down"); });

    expect(await press("question coach", "999999")).toMatchObject({ result: { critique: "Too broad." } });
  });

  it("still charges for a synthesis that is saved when its progress row fails", async () => {
    recordProgress.mockRejectedValue(new Error("database down"));

    expect(await press("synthesis", "999999")).toMatchObject({ saved: true });
    expect(ledger.settle.mock.calls[0]![0].chargedCredits).toBeGreaterThan(0);
  });

  it("keeps a typed topic when the price changed", async () => {
    expect(await press("question coach", "0", { topic: "A new topic" })).toMatchObject({ topic: "A new topic" });
  });
});

describe("the buttons", () => {
  beforeEach(() => {
    // Already run once, so the coach and the synthesis ask before replacing.
    rows.project.coachOutput = null;
  });

  it.each(every)("%s: shows the price the server holds, and sends it", async (name) => {
    const price = await serverPrice(name);
    const entry = await button(name);

    expect(entry.textContent).toBe(`${RUNS[name].label} · up to ${price.toLocaleString("en-US")} credits`);
    if (entry.form) expect(new FormData(entry.form).get("quotedCredits")).toBe(String(price));
  });

  it.each(every)("%s: can't be pressed for more than is left, and says why", async (name) => {
    const price = await serverPrice(name);
    const entry = await button(name, price - 1);

    expect(entry.disabled).toBe(true);
    const reasons = entry.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(reasons).toContain(`This needs up to ${price} credits and you have ${price - 1} left today.`);
  });

  it("names the sources on a first synthesis", async () => {
    rows.artifacts = [];
    const price = await serverPrice("synthesis");
    render(await page("synthesis"));

    expect(screen.getByRole("button", { name: `Synthesise 4 sources · up to ${price} credits` })).toBeTruthy();
  });

  it("asks the coach straight away with nothing saved yet", async () => {
    rows.project.researchQuestion = null;
    const price = await serverPrice("question coach");
    render(await page("question"));

    const entry = screen.getByRole<HTMLButtonElement>("button", { name: `Interrogate my topic · up to ${price} credits` });
    expect(new FormData(entry.form!).get("quotedCredits")).toBe(String(price));
  });

  it("prices replacing every brief in the dialog", async () => {
    rows.sections = rows.sections.map((row) => ({ ...row, brief: { purpose: "p", avoid: "a", argument: "b", literaturePoints: [], methodology: null, generic: false, packSourceIds: [] } }));
    const price = await serverPrice("all briefs");
    render(await page("outline"));
    fireEvent.click(screen.getByRole("button", { name: "Regenerate all briefs" }));

    expect(within(screen.getByRole("dialog")).getByRole("button", { name: `Regenerate · up to ${price} credits` })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Regenerate this brief · up to \d+ credits$/ })).toHaveLength(4);
  });

  it("prices each brief from its own sources", async () => {
    render(await page("outline"));
    const prices = new Map(screen.getAllByRole<HTMLButtonElement>("button", { name: /^Write this brief/ })
      .map((entry) => [new FormData(entry.form!).get("sectionId"), shown(entry)]));

    expect(prices.get("part1")).toBe(await serverPrice("a part's brief"));
    expect(prices.get("part1")).toBeGreaterThan(prices.get("part2")!);
  });

  it("keeps the lines about credits left, without the price", async () => {
    rows.artifacts = [];
    const { unmount } = render(await page("synthesis"));
    expect(screen.getByText("One generation. 900 of 1,000 credits left today.")).toBeTruthy();
    unmount();
    render(await page("outline"));
    expect(screen.getByText("One generation for all 2 chapters. 900 of 1,000 credits left today.")).toBeTruthy();
  });

  it("prices only the tab that is open", async () => {
    render(await page("synthesis"));

    // Not the review: its estimate was already made for every tab.
    for (const tab of ["question", "outline", "draft"]) {
      for (const entry of within(screen.getByTestId(tab)).queryAllByRole<HTMLButtonElement>("button", { name: /^(Interrogate|Write \d|Write this|Run)/ })) {
        expect(entry.textContent).not.toContain("credits");
      }
    }
  });

  it.each(["question coach", "synthesis", "all briefs", "a chapter's brief"])("%s: a new price is announced", async (name) => {
    const entry = await button(name);
    // What makes each of them cost more: a longer field, or longer cards.
    rows.project.field = "A much longer field of study. ".repeat(200);
    rows.sources = rows.sources.map((row) => ({ ...row, sourceCard: { ...(row.sourceCard as object), objective: "Longer. ".repeat(900) } }));
    await act(async () => { fireEvent.click(entry); });

    expect((await screen.findByRole("alert")).textContent).toBe(CHANGED);
  });

  it("shows the new price when it went up, and runs nothing", async () => {
    rows.artifacts = [];
    render(await page("synthesis"));
    const entry = screen.getByRole<HTMLButtonElement>("button", { name: /^Synthesise 4/ });
    const before = shown(entry);
    // The cards were corrected in another tab since.
    rows.sources = rows.sources.map((row) => ({ ...row, sourceCard: { ...(row.sourceCard as object), objective: "Longer. ".repeat(900) } }));
    await act(async () => { fireEvent.click(entry); });

    expect(await screen.findByText(CHANGED)).toBeTruthy();
    expect(shown(screen.getByRole("button", { name: /^Synthesise 4/ }))).toBeGreaterThan(before);
    expectNothingRan();
  });

  it("keeps a new price on the button that asks again in a dialog", async () => {
    const entry = await button("synthesis");
    const before = shown(entry);
    rows.sources = rows.sources.map((row) => ({ ...row, sourceCard: { ...(row.sourceCard as object), objective: "Longer. ".repeat(900) } }));
    await act(async () => { fireEvent.click(entry); });
    await screen.findByText(CHANGED);
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));

    expect(shown(within(screen.getByRole("dialog")).getByRole("button", { name: /^Regenerate/ }))).toBeGreaterThan(before);
  });
});

describe("the coach's price", () => {
  it("is for the longest topic, so typing doesn't change it", async () => {
    const price = await serverPrice("question coach");
    const entry = await button("question coach");
    expect((await press("question coach", "0", { topic: "x".repeat(500) })).quote).toBe(price);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "y".repeat(480) } });
    expect(shown(entry)).toBe(price);
  });

  it("sends the topic in the box with the price", async () => {
    const entry = await button("question coach");
    provider.answer = answers.coach;
    await act(async () => { fireEvent.click(entry); });

    expect(await screen.findByText("Too broad.")).toBeTruthy();
    expect(ledger.reserve).toHaveBeenCalledOnce();
  });
});

describe("the coach's answer on screen", () => {
  const type = (topic: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value: topic } });
  /** Opens the dialog and asks. The button outside it says "Ask again" once there is an answer. */
  async function askCoach() {
    provider.answer = answers.coach;
    fireEvent.click(screen.getByRole("button", { name: /^(Interrogate my topic|Ask again)$/ }));
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Ask again/ })); });
  }
  /** Asks after the price rose above the one on the page. */
  async function askAtHigherPrice() {
    rows.project.field = "A much longer field of study. ".repeat(200);
    await askCoach();
    expect(await screen.findByText(CHANGED)).toBeTruthy();
    expect(provider.fetch).toHaveBeenCalledOnce();
  }

  beforeEach(async () => {
    // Nothing keeps this answer but the screen.
    save.mockImplementation(async () => { throw new Error("database down"); });
    render(await page("question"));
    await askCoach();
    await screen.findByText("Too broad.");
  });

  it("stays when the price changed, though it could not be saved", async () => {
    // The same topic, retyped.
    type(" sleep  AND grades");
    await askAtHigherPrice();

    expect(screen.getByText("Too broad.")).toBeTruthy();
    expect(screen.queryByText(/These answer an earlier topic/)).toBeNull();
  });

  it("is said to be for the earlier topic when a new one was typed", async () => {
    type("Homework and stress");
    await askAtHigherPrice();

    expect(screen.getByText(/These answer an earlier topic — “Sleep and grades”/)).toBeTruthy();
  });

  it("does not come back after a discard when the price changed", async () => {
    save.mockImplementation(async () => ({ count: 1 }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Discard this run" })); });
    expect(screen.queryByText("Too broad.")).toBeNull();
    await askAtHigherPrice();

    expect(screen.queryByText("Too broad.")).toBeNull();
  });

  it("refreshes the credits left after a run", () => {
    expect(refresh).toHaveBeenCalledOnce();
  });
});

describe("the critique's price", () => {
  const write = (text: string) => {
    rows.sections = rows.sections.map((row) => (row.id === "part1" ? { ...row, studentContent: text } : row));
  };
  const priceOf = async (text: string) => {
    write(text);
    return (await press("critique", "0", { expectedText: text })).quote!;
  };

  it("moves in steps of 2,000 characters of the student's text", async () => {
    const short = await priceOf("a");

    expect(await priceOf("a".repeat(2_000))).toBe(short);
    const next = await priceOf("a".repeat(2_001));
    expect(next).toBeGreaterThan(short);
    expect(await priceOf("a".repeat(4_000))).toBe(next);
    expect(await priceOf("One.\n\nTwo [@s1] and [@gone].\n\n" + "b".repeat(1_900))).toBe(short);
  });

  it("follows the text once it is saved, and not before", async () => {
    const { rerender } = render(await page("draft"));
    const critique = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Run critique/ });
    const before = shown(critique());
    const text = "c".repeat(5_000);
    fireEvent.change(screen.getByRole("textbox", { name: /writing|words/i }), { target: { value: text } });
    expect(shown(critique())).toBe(before);

    write(text);
    rerender(await page("draft"));
    expect(shown(critique())).toBe((await press("critique", "0", { expectedText: text })).quote);
    expect(shown(critique())).toBeGreaterThan(before);
    expect(vi.mocked(saveSectionTextAction)).not.toHaveBeenCalled();
  });

  it("keeps the last comments on screen when the price changed", async () => {
    render(await page("draft"));
    provider.answer = answers.critique;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Run critique/ })); });
    await screen.findByText("Hedging");
    rows.sources = rows.sources.map((row) => ({ ...row, sourceCard: { ...(row.sourceCard as object), objective: "Longer. ".repeat(900) } }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Run critique again/ })); });

    expect(await screen.findByText(CHANGED)).toBeTruthy();
    expect(screen.getByText("Hedging")).toBeTruthy();
  });
});
