// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import type { ComponentProps, ReactNode } from "react";
import { cleanup, render } from "@testing-library/react";
import { NextRequest } from "next/server";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ session: null as object | null, state: null as object | null }));
const sessionHelper = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() => vi.fn());

vi.mock("next/link", () => ({
  default: ({ prefetch, ...props }: ComponentProps<"a"> & { prefetch?: boolean }) => (
    <a data-prefetch={String(prefetch)} {...props} />
  ),
}));
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), redirect }));
vi.mock("@/src/ui/app/notice-toast", () => ({ NoticeToast: () => null }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getSession: async () => ({ data: { session: auth.session } }) } }),
}));
// Every helper, whatever its name, is counted and answers with the state.
vi.mock("@/src/server/auth/session", async (original) => {
  const helpers = Object.keys(await original<object>());
  return Object.fromEntries(helpers.map((name) => [name, async () => { sessionHelper(name); return auth.state; }]));
});

import LegalLayout from "@/app/(legal)/layout";
import PrivacyPage, { metadata as privacyMetadata } from "@/app/(legal)/privacy/page";
import TermsPage, { metadata as termsMetadata } from "@/app/(legal)/terms/page";
import { proxy } from "@/proxy";
import { AuthFormShell } from "@/src/features/auth/ui/auth-form-shell";
import { LandingPage } from "@/src/features/landing/ui/landing-page";
import { AGREEMENT_VERSION } from "@/src/features/legal/domain/agreement";
import { DataPrivacySection } from "@/src/features/settings/ui/sections/data-privacy";
import { ToastProvider } from "@/src/ui/toast-context";

const words = (node: Element | null) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");
const inLayout = (page: ReactNode) => parse(renderToString(<LegalLayout>{page}</LegalLayout>));

const pages = [
  { path: "/privacy", file: "docs/legal/privacy.md", open: PrivacyPage, metadata: privacyMetadata, title: "Privacy" },
  { path: "/terms", file: "docs/legal/terms.md", open: TermsPage, metadata: termsMetadata, title: "Terms" },
];

/** The file's text as [tag, words], read without the page's own Markdown reader. */
function written(file: string) {
  const plain = (text: string) => text.replace(/\*\*/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim();
  const lines = readFileSync(file, "utf8").split(/\r?\n/).filter((line) => line.trim());

  return lines.flatMap((line, index): [string, string][] => {
    const heading = line.match(/^(#+) (.*)$/);
    if (heading) return [[`h${heading[1].length}`, plain(heading[2])]];
    if (line.startsWith("- ")) return [["li", plain(line.slice(2))]];
    if (/^\|[\s|-]+\|$/.test(line)) return [];
    if (line.startsWith("|")) {
      const tag = /^\|[\s|-]+\|$/.test(lines[index + 1] ?? "") ? "th" : "td";
      return line.slice(1, -1).split("|").map((cell) => [tag, plain(cell)]);
    }
    return [["p", plain(line)]];
  });
}

afterEach(() => {
  cleanup();
  auth.session = null;
  auth.state = null;
});

describe.each(pages)("$path", ({ path, file, open, metadata, title }) => {
  it("shows its file word for word, in order, and nothing else", async () => {
    const page = inLayout(await open());
    const main = page.querySelector("main")!;
    const shown = [...main.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li,th,td")].map((node) => [
      node.tagName.toLowerCase(),
      words(node),
    ]);

    expect(shown.length).toBeGreaterThan(20);
    expect(shown).toEqual(written(file));
    // Anything outside those tags would show up here.
    const squeeze = (text: string) => text.replace(/\s+/g, "");
    expect(squeeze(main.textContent!)).toBe(squeeze(written(file).map(([, text]) => text).join("")));
    expect(main.querySelectorAll("h1 ~ p strong, li strong").length).toBe(
      readFileSync(file, "utf8").match(/\*\*[^*]+\*\*/g)?.length ?? 0,
    );
  });

  it.each([
    ["a visitor", null, null],
    ["a student", {}, { authUser: {}, appUser: { onboardingCompleted: true }, refused: false }],
    ["a student who hasn't agreed", {}, { authUser: {}, appUser: { onboardingCompleted: false }, refused: false }],
    ["a refused student", {}, { authUser: {}, appUser: null, refused: true }],
  ])("opens for %s, with no redirect and no sign-in check", async (_, session, state) => {
    auth.session = session;
    auth.state = state;

    const response = await proxy(new NextRequest(`http://localhost:3000${path}`));
    const page = inLayout(await open());

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(words(page.querySelector("h1"))).toBe(title);
    expect(redirect).not.toHaveBeenCalled();
    expect(sessionHelper).not.toHaveBeenCalled();
  });

  it("has a title, one h1, and skips no heading level", async () => {
    const page = inLayout(await open());
    const levels = [...page.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h) => Number(h.tagName[1]));

    expect(metadata.title).toBe(title);
    expect(levels.filter((level) => level === 1)).toHaveLength(1);
    expect(levels[0]).toBe(1);
    levels.forEach((level, index) => expect(level - (levels[index - 1] ?? 0)).toBeLessThanOrEqual(1));
  });

  it("starts with a skip link, and links to both pages and the report email from its footer", async () => {
    const page = inLayout(await open());
    const skip = page.querySelector("a")!;

    expect(words(skip)).toBe("Skip to content");
    expect(page.querySelector(skip.getAttribute("href")!)?.tagName).toBe("MAIN");
    expect([...page.querySelectorAll("footer a")].map((a) => [words(a), a.getAttribute("href")])).toEqual([
      ["Privacy", "/privacy"],
      ["Terms", "/terms"],
      ["Report a problem", "mailto:thales@kianangeles.dev?subject=Problem%20in%20Thales"],
    ]);
  });

  it("carries no style or script of its own, which the CSP would refuse", async () => {
    expect(inLayout(await open()).querySelectorAll("style, script")).toHaveLength(0);
  });
});

describe("the links in the text", () => {
  const links = async (open: () => Promise<ReactNode>) =>
    [...inLayout(await open()).querySelectorAll("main a")].map((a) => [words(a), a.getAttribute("href")]);

  it("go where they say", async () => {
    expect(await links(PrivacyPage)).toEqual([
      ["thales@kianangeles.dev", "mailto:thales@kianangeles.dev"],
      ["thales@kianangeles.dev", "mailto:thales@kianangeles.dev"],
      ["privacy.gov.ph", "https://privacy.gov.ph"],
    ]);
    expect(await links(TermsPage)).toEqual([
      ["Privacy page", "/privacy"],
      ["thales@kianangeles.dev", "mailto:thales@kianangeles.dev"],
    ]);
  });
});

describe("what the Privacy page says about Groq", () => {
  it("no longer says that it names chats, and carries the new date", async () => {
    const page = inLayout(await PrivacyPage());
    const row = [...page.querySelectorAll("main tr")].find((entry) => words(entry.querySelector("td")) === "Groq")!;

    expect(words(row.querySelectorAll("td")[1]!))
      .toBe("The same, but as text only, when it reads papers, when you choose it, or when Gemini can't answer");
    expect(words(page.querySelector("main"))).toContain("Last updated 31 December 2026");
    // Problem reports are new on it, so everyone agrees again.
    expect(AGREEMENT_VERSION).toBe("2026-12-31");
  });
});

describe("the tables on the Privacy page", () => {
  it("are real tables, each in a box the keyboard can scroll", async () => {
    const tables = [...inLayout(await PrivacyPage()).querySelectorAll("main table")];

    expect(tables).toHaveLength(2);
    expect(tables.map((table) => table.parentElement!.getAttribute("aria-label"))).toEqual(["What, Why", "Who, What they get"]);
    for (const table of tables) {
      const box = table.parentElement!;
      expect(box.getAttribute("role")).toBe("region");
      expect(box.tabIndex).toBe(0);
      expect(box.className).toContain("tableBox");
      expect(table.querySelectorAll('thead th[scope="col"]')).toHaveLength(2);
      expect(table.querySelectorAll("tbody tr").length).toBeGreaterThan(5);
    }
  });
});

describe("the pages' styles", () => {
  const css = readFileSync("src/features/legal/ui/legal.module.css", "utf8");
  const print = css.slice(css.indexOf("@media print"));

  it("scroll a wide table inside its own box, and let it out in print", () => {
    expect(css.match(/^\.tableBox \{([^}]*)\}/m)?.[1]).toMatch(/overflow-x: auto;/);
    expect(print).toMatch(/\.tableBox \{[^}]*overflow: visible;/);
  });

  it("print dark on white, whichever theme is saved", () => {
    expect(print).toMatch(/color-scheme: light;/);
    expect(print).toMatch(/--ground: #fff;/);
    expect(print).toMatch(/--ink: #000;/);
  });

  it("don't use the app's switching colours or the home page's gold", () => {
    const app = readFileSync("app/globals.css", "utf8");
    const switching = new Set([...app.matchAll(/^\s*(--[\w-]+): *(?:#|rgba)/gm)].map(([, name]) => name));
    const used = [...css.matchAll(/var\((--[\w-]+)/g)].map(([, name]) => name);

    expect(used.filter((name) => switching.has(name) || name.startsWith("--gold"))).toEqual([]);
    expect(css).toMatch(/--gold: var\(--ink\);/);
  });
});

describe("the links to the pages", () => {
  const both = [["Privacy page", "/privacy"], ["Terms", "/terms"]];
  const legalLinks = (root: ParentNode) =>
    [...root.querySelectorAll('a[href="/privacy"], a[href="/terms"]')].map((a) => [words(a), a.getAttribute("href")]);

  it("are in the home page's footer, under The fine print", () => {
    const page = parse(renderToString(<LandingPage />));
    const group = [...page.querySelectorAll("footer p")].find((p) => words(p) === "The fine print")!.parentElement!;

    expect(legalLinks(group)).toEqual([["Privacy", "/privacy"], ["Terms", "/terms"]]);
  });

  it.each([
    ["sign in", "Sign in", false],
    ["sign in with only Google", "Sign in", true],
    ["sign up", "Create account", false],
  ])("are on the form to %s", (_, submitLabel, googleOnly) => {
    const { container } = render(
      <AuthFormShell title="Title" description="Text" submitLabel={submitLabel} alternateHref="/signup"
        alternateLabel="Other" alternateText="Text" action={vi.fn(async () => ({}))} googleOnly={googleOnly}
        googleAuth={{ enabled: true, redirectHref: "/api/auth/google" }} />,
    );

    expect([...container.querySelectorAll("p")].map(words)).toContain("Read the Privacy page and the Terms.");
    expect(legalLinks(container)).toEqual(both);
  });

  it("are in Settings, after what it says about documents", () => {
    const { container } = render(<ToastProvider><DataPrivacySection accountDeletionEnabled needsNewInvite={false} storageUsedBytes={0} /></ToastProvider>);

    expect(words(container)).toContain(
      "Other students can't see your documents. The AI services receive what they need to answer, and Google may read it. If you flag a chat reply, that reply, your question and your note are kept so Thales can learn from mistakes; they're deleted with the chat or your account. Deleting can't be undone.",
    );
    expect(words(container)).not.toContain("private to this account");
    expect(legalLinks(container)).toEqual(both);
  });
});

describe("the home page's answer about documents", () => {
  it.each([
    ["the page", () => parse(renderToString(<LandingPage />))],
    ["the design file", () => parse(readFileSync("docs/brand/home-page/prototype.html", "utf8"))],
  ])("says who can see them, in %s", (_, read) => {
    const question = [...read().querySelectorAll("details")].find((d) => words(d).startsWith("Who can see my documents?"))!;

    expect(words(question.querySelector("p"))).toBe(
      "Other students can’t. Kian, who runs Thales, can open the database, but only does it to fix problems. The free AI services receive the text they need to answer, and people at Google may read it, so don’t upload anything confidential.",
    );
  });
});
