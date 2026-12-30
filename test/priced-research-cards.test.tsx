// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Reading papers into cards shows its price first: one paper from its text or
// its PDF, and every missing one at once. The chat's two ways of reading papers
// call the same batch action.

const mocks = vi.hoisted(() => ({ file: { mimeType: "application/pdf", dataBase64: "AAAA" } as object | null, credits: 0, pageCount: undefined as number | undefined }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not found"); },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/research/p1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/src/lib/config/env", () => ({ env: { geminiApiKey: "fixture", groqApiKey: "fixture" }, isProduction: false }));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/lib/db/client", async () => ({ prisma: (await import("./support/priced-research")).prisma }));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: async () => ({}) }));
vi.mock("@/src/features/documents/server/grounding", async (original) => ({
  ...(await original<object>()), buildDocumentGroundingContext: async () => ({ file: mocks.file, pageCount: mocks.pageCount }),
}));
vi.mock("@/src/server/auth/session", () => ({ requireOnboardedAppUser: async () => ({ id: "owner", timeZone: "UTC" }) }));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: async () => ({ preferredProvider: "GROQ", askAboutSelection: false }),
  readPreferencesForCurrentUser: async () => ({ askAboutSelection: false }),
}));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
vi.mock("@/src/features/usage/server/period", async () => (await import("./support/priced-research")).period);
// The one constant price, raised by a test to stand for a deploy that changed it.
vi.mock("@/src/features/research/server/source-card-cost", async (original) => {
  const { sourceCardEstimate } = await original<typeof import("@/src/features/research/server/source-card-cost")>();
  return { sourceCardEstimate: (pdf?: never) => ({ ...sourceCardEstimate(pdf), credits: sourceCardEstimate(pdf).credits + mocks.credits }) };
});

import ResearchSourcePage from "@/app/(app)/research/[projectId]/sources/[sourceId]/page";
import {
  generateNextMissingCardAction, generateSourceCardAction, generateSourceCardFromPdfAction,
} from "@/src/features/research/actions/source-cards";
import { cardVersion } from "@/src/features/research/domain/source-card";
import { sourceCardEstimate } from "@/src/features/research/server/source-card-cost";
import { BatchCardButton } from "@/src/features/research/ui/batch-card-button";
import { ChatPapersReading } from "@/src/features/research/ui/chat-papers-reading";
import { estimateUsage } from "@/src/features/usage/domain/credits";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";
import { UsageProvider } from "@/src/features/usage/ui/usage-context";
import { answers, ledger, provider, resetPricedResearch, rows, save, scannedSource, unreadSource } from "./support/priced-research";

const CHANGED = "The price changed. Check it and try again.";
const price = () => sourceCardEstimate().credits;

const withUsage = (children: ReactNode, remainingCredits = 900) => (
  <UsageProvider initialUsage={{ remainingCredits } as UsageSnapshot}>{children}</UsageProvider>
);
const showSource = async (sourceId: string, remainingCredits?: number) => render(withUsage(await ResearchSourcePage({
  params: Promise.resolve({ projectId: "p1", sourceId }),
}), remainingCredits));

const ONE = {
  "from its text": { action: generateSourceCardAction, sourceId: "s5", fields: {} },
  "from its PDF": { action: generateSourceCardFromPdfAction, sourceId: "s7", fields: { confirmed: "true" } },
} as const;
const each = Object.keys(ONE) as (keyof typeof ONE)[];

async function press(name: keyof typeof ONE, quotedCredits?: string, extra: Record<string, string> = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ sourceId: ONE[name].sourceId, ...ONE[name].fields, ...extra })) data.set(key, value);
  if (quotedCredits !== undefined) data.set("quotedCredits", quotedCredits);
  return ONE[name].action({}, data);
}

function expectNothingRan() {
  expect(provider.fetch).not.toHaveBeenCalled();
  expect(ledger.reserve).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
}
const click = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

beforeEach(() => {
  vi.resetAllMocks();
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  resetPricedResearch();
  mocks.credits = 0;
  mocks.pageCount = undefined;
  mocks.file = { mimeType: "application/pdf", dataBase64: "AAAA" };
  provider.answer = answers.card;
  rows.sources = [...rows.sources, unreadSource(5), unreadSource(6), scannedSource(7)];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("one paper", () => {
  it.each(each)("%s: runs nothing for a missing, made-up or lower price", async (name) => {
    for (const quote of [undefined, "", "-5", "1e9x", String(price() - 1)]) {
      expect(await press(name, quote)).toEqual({ message: CHANGED, quote: price() });
    }
    expectNothingRan();
  });

  it.each(each)("%s: runs at the price, and never charges more", async (name) => {
    provider.inputTokens = 900_000;
    expect(await press(name, String(price()))).toEqual({ saved: true });

    expect(ledger.reserve).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ estimatedCredits: price() }));
    expect(ledger.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ actualCredits: price(), chargedCredits: price(), inputTokens: 900_000 }),
    );
  });

  it.each(each)("%s: costs 0 when the answer can't be used", async (name) => {
    provider.answer = { nothing: true };
    expect((await press(name, "999")).message).toBeTruthy();
    expect(ledger.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actualCredits: 0, chargedCredits: 0, inputTokens: expect.any(Number), geminiCalls: name === "from its PDF" ? 1 : 0,
    }));
  });

  it.each(each)("%s: costs 0 when the card can't be saved, or the paper is gone", async (name) => {
    save.mockImplementationOnce(async () => { throw new Error("database down"); });
    expect((await press(name, "999")).message).toBeTruthy();
    save.mockImplementationOnce(async () => ({ count: 0 }));
    expect((await press(name, "999")).message).toBe("That source could not be found.");

    expect(ledger.settle.mock.calls.map(([entry]) => entry.chargedCredits)).toEqual([0, 0]);
  });

  it("shows the price on a first card, and on a new one", async () => {
    const { unmount } = await showSource("s5");
    const first = screen.getByRole<HTMLButtonElement>("button", { name: `Generate card · up to ${price()} credits` });
    expect(Object.fromEntries(new FormData(first.form!))).toEqual({ sourceId: "s5", cardVersion: "none-none", quotedCredits: String(price()) });
    unmount();

    await showSource("s1");
    const again = screen.getByRole<HTMLButtonElement>("button", { name: `Regenerate card · up to ${price()} credits` });
    expect(Object.fromEntries(new FormData(again.form!))).toEqual({ sourceId: "s1", cardVersion: cardVersion(rows.sources.find(({ id }) => id === "s1") as never), regenerate: "true", quotedCredits: String(price()) });
  });

  it("shows it on both steps of re-reading a corrected card", async () => {
    rows.sources = rows.sources.map((row) => (row.id === "s1"
      ? { ...row, cardEditedAt: new Date(), sourceCard: { ...(row.sourceCard as object), rulesVersion: 2 } } : row));
    await showSource("s1");
    await click(`Re-read for page links · up to ${price()} credits`);

    const entry = screen.getByRole<HTMLButtonElement>("button", { name: `Re-read anyway · up to ${price()} credits` });
    expect(new FormData(entry.form!).get("quotedCredits")).toBe(String(price()));
  });

  it("names the credits and the Google AI request before reading a PDF", async () => {
    await showSource("s7");
    await click("Let Google AI read the PDF");
    const dialog = screen.getByRole("dialog", { name: "Spend a Google AI request?" });

    expect(dialog.textContent).toContain("This will spend one of your Google AI requests for today");
    expect(dialog.textContent).toContain(`up to ${price()} credits`);
    expectNothingRan();
    await click(`Read it with Google AI · up to ${price()} credits`);
    expect(save).toHaveBeenCalledOnce();
  });

  it("shows the new price when it went up", async () => {
    await showSource("s5");
    const before = price();
    mocks.credits = 25;
    await click(/^Generate card/);

    expect((await screen.findByRole("alert")).textContent).toBe(CHANGED);
    expect(screen.getByRole("button", { name: `Generate card · up to ${before + 25} credits` })).toBeTruthy();
    expectNothingRan();
  });

  it("can't be pressed for more than is left, and says why", async () => {
    await showSource("s5", price() - 1);
    const entry = screen.getByRole<HTMLButtonElement>("button", { name: /^Generate card/ });

    expect(entry.disabled).toBe(true);
    expect(document.getElementById(entry.getAttribute("aria-describedby")!)!.textContent)
      .toBe(`This needs up to ${price()} credits and you have ${price() - 1} left today.`);
  });
});

describe("a card read from the PDF itself", () => {
  const file = { id: "d7", extractionStatus: "INSUFFICIENT", extractedText: null, storageBucket: "documents", storagePath: "sam/7.pdf", fileSizeBytes: 900_000 };
  const setPdf = (extra: { pageCount: number | null; fileSizeBytes?: number }) => {
    rows.sources = rows.sources.map((row) => (row.id === "s7" ? { ...row, document: { ...file, ...extra } } : row));
  };
  const pdfPrice = (pages: number) => estimateUsage({
    provider: "GEMINI", promptChars: 1_200 + pages * 520 * 4, maxOutputTokens: 4_096, signals: { hasPdf: true, documentCount: 0 },
  }).credits;

  it.each([["counted", 141, 141], ["guessed from the size", null, 20]])("costs what its pages cost, shown and held: %s", async (_, pageCount, pages) => {
    setPdf({ pageCount });
    await showSource("s7", 5_000);
    await click("Let Google AI read the PDF");
    expect(screen.getByRole("dialog").textContent).toContain(`It also uses up to ${pdfPrice(pages)} credits.`);
    await click(`Read it with Google AI · up to ${pdfPrice(pages)} credits`);

    expect(pdfPrice(pages)).toBeGreaterThan(price());
    expect(ledger.reserve).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ estimatedCredits: pdfPrice(pages) }));
  });

  it("runs nothing when the pages were counted after the price was shown and it costs more now", async () => {
    setPdf({ pageCount: 141 });
    expect(await press("from its PDF", String(pdfPrice(20)))).toEqual({ message: CHANGED, quote: pdfPrice(141) });
    expectNothingRan();
  });

  it("uses the pages counted while the file was fetched for this press", async () => {
    setPdf({ pageCount: null });
    mocks.pageCount = 141;
    expect(await press("from its PDF", String(pdfPrice(20)))).toEqual({ message: CHANGED, quote: pdfPrice(141) });
    expectNothingRan();
  });
});

describe("the next paper of a batch", () => {
  const next = (quoted?: unknown, only?: string[]) => generateNextMissingCardAction("p1", [], only, quoted as number);

  it("stops before any provider call for a missing, made-up or lower price", async () => {
    for (const quote of [undefined, null, "40; drop", -5, 1.5, Number.NaN, Infinity, {}, price() - 1]) {
      expect(await next(quote)).toEqual({ status: "stopped", reason: "price-changed", message: CHANGED, quote: price() });
    }
    expectNothingRan();
  });

  it("runs at the price, and never charges more", async () => {
    provider.inputTokens = 900_000;
    expect(await next(price())).toMatchObject({ status: "saved", sourceId: "s5", remaining: 1 });
    expect(ledger.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ actualCredits: price(), chargedCredits: price() }),
    );
  });

  it("costs 0 when the card can't be used or saved", async () => {
    save.mockImplementationOnce(async () => { throw new Error("database down"); });
    expect(await next(price())).toMatchObject({ status: "skipped" });
    provider.answer = { nothing: true };
    expect(await next(price())).toMatchObject({ status: "skipped" });
    expect(ledger.settle.mock.calls.map(([entry]) => entry.chargedCredits)).toEqual([0, 0]);
  });

  it("is done, whatever the price, when nothing is left", async () => {
    rows.sources = rows.sources.filter(({ sourceCard }) => sourceCard !== null);
    expect(await next()).toEqual({ status: "done" });
  });
});

/** Raises the price once `count` cards are saved, as a deploy halfway would. */
function raiseAfter(count: number) {
  let saved = 0;
  save.mockImplementation(async () => {
    saved += 1;
    if (saved === count) mocks.credits = 25;
    return { count: 1 };
  });
}
const readIds = () => rows.sources.filter(({ sourceCard }) => sourceCard !== null).map(({ id }) => id);

describe("Generate all missing cards", () => {
  const open = async () => {
    render(withUsage(<BatchCardButton projectId="p1" missingCardCount={2} />));
    await click("Generate all missing cards");
    return screen.findByRole("dialog");
  };

  it("names the price of each card and of all of them before it starts", async () => {
    const dialog = await open();

    expect(dialog.textContent).toContain(`Each card uses up to ${price()} credits.`);
    expect(within(dialog).getByText("You have 900 of 1,000 credits left today.")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: `Generate 2 cards · up to ${2 * price()} credits` })).toBeTruthy();
    expectNothingRan();
  });

  it("reads only the papers that were counted", async () => {
    await open();
    rows.sources = [...rows.sources, unreadSource(8)];
    await click(/^Generate 2 cards/);

    expect(await screen.findByText(/^2 cards generated\./)).toBeTruthy();
    expect(readIds()).not.toContain("s8");
  });

  it("stops with the new price when it goes up partway, and keeps what is read", async () => {
    await open();
    const before = price();
    raiseAfter(1);
    await click(/^Generate 2 cards/);

    const status = await screen.findByText(/^The price changed/);
    expect(status.textContent).toContain(`Each card now uses up to ${before + 25} credits.`);
    expect(status.textContent).toContain("1 card generated before it stopped, and saved.");
    expect(ledger.reserve).toHaveBeenCalledOnce();
    expect(readIds()).toContain("s5");

    // The student decides again, at the new price.
    await click("Generate all missing cards");
    expect(await screen.findByRole("button", { name: `Generate 1 card · up to ${before + 25} credits` })).toBeTruthy();
  });

  it("can start when there is enough for one card, and not below that", async () => {
    ledger.remaining = price();
    let dialog = await open();
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: /^Generate 2/ }).disabled).toBe(false);
    cleanup();
    ledger.remaining = price() - 1;
    dialog = await open();
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: /^Generate 2/ }).disabled).toBe(true);
    expect(dialog.textContent).toContain(`and you have ${price() - 1} left today.`);
  });
});

describe("reading papers from the chat", () => {
  const open = async () => {
    render(withUsage(<ChatPapersReading projectId="p1" sourceIds={["s5", "s6", "s7"]} startOpen />));
    return screen.findByRole<HTMLButtonElement>("button", { name: "Read papers" });
  };

  it("sends the price in the question, and reads only the papers it counted", async () => {
    await open();
    expect(screen.getByText(`Read the 2 new papers so I can answer from them? Uses up to ${2 * price()} credits. You have 900 left.`)).toBeTruthy();
    // Its text arrives after the count: not part of what was agreed to.
    rows.sources = rows.sources.map((row) => (row.id === "s7" ? unreadSource(7) : row));
    await click("Read papers");

    expect(await screen.findByText(/^All 2 read\./)).toBeTruthy();
    expect(readIds()).not.toContain("s7");
  });

  it("stops with the new price when it goes up partway, and asks again", async () => {
    await open();
    const before = price();
    raiseAfter(1);
    await click("Read papers");

    const status = await screen.findByText(/^The price changed/);
    expect(status.textContent).toContain(`Each paper now uses up to ${before + 25} credits.`);
    expect(ledger.reserve).toHaveBeenCalledOnce();
    await click("Read the rest");
    expect(await screen.findByText(`Read the 1 new paper so I can answer from it? Uses up to ${before + 25} credits. You have 900 left.`)).toBeTruthy();
    await click("Read papers");
    expect(await screen.findByText(/^All 1 read\./)).toBeTruthy();
  });

  it("can't start with less than one paper needs", async () => {
    ledger.remaining = price() - 1;
    expect((await open()).disabled).toBe(true);
    expect(screen.getByText(`This needs up to ${2 * price()} credits and you have ${price() - 1} left today.`)).toBeTruthy();
  });
});
