// @vitest-environment jsdom

import { DocumentExtractionStatus } from "@prisma/client";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A summary shows its price first, on the page and to the server. The real
// page, form, action, provider client and meter run here; what is faked is the
// network, the database and storage.

const mocks = vi.hoisted(() => ({
  findDocument: vi.fn(),
  transaction: vi.fn(),
  reserve: vi.fn(),
  settle: vi.fn(),
  release: vi.fn(),
  download: vi.fn(),
}));

class Redirected extends Error {}

const supabase = { storage: { from: () => ({ download: mocks.download }) } } as never;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  redirect: (url: string) => { throw new Redirected(url); },
  useRouter: vi.fn(),
  usePathname: () => "/documents/doc",
}));
vi.mock("@/src/lib/config/env", () => ({ env: { geminiApiKey: "fixture" }, isProduction: false }));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: { document: { findFirst: mocks.findDocument }, $transaction: mocks.transaction },
}));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: async () => supabase }));
vi.mock("@/src/server/auth/session", () => ({
  getOptionalOnboardedAppUser: async () => ({ id: "owner", timeZone: "UTC" }),
  requireOnboardedAppUser: async () => ({ id: "owner", timeZone: "UTC" }),
}));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: async () => ({ preferredProvider: "GEMINI" }),
  readPreferencesForCurrentUser: async () => ({}),
}));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
vi.mock("@/src/features/usage/server/period", () => ({
  sweepExpiredReservations: vi.fn(),
  openPeriod: async () => ({ id: "period", geminiRequests: 0, geminiRequestAllowance: 18 }),
  reserveCreditsWithEntry: mocks.reserve,
  settleReservation: mocks.settle,
  releaseReservation: mocks.release,
  readUsageSnapshot: async () => ({ remainingCredits: 900, allowanceCredits: 1_000 }),
}));
vi.mock("@/src/features/documents/server/collections", () => ({ listCollectionsForCurrentUser: async () => [] }));
vi.mock("@/src/features/documents/server/library", () => ({ getResearchUseCounts: async () => new Map() }));
vi.mock("@/src/features/study-partner/server/sessions", () => ({
  getLatestDocumentChatSessionForCurrentUser: async () => null,
}));
// Parts of the page that have nothing to do with a summary's price.
vi.mock("@/src/ui/app/notice-toast", () => ({ NoticeToast: () => null }));
vi.mock("@/src/features/documents/ui/detail/document-detail-header", () => ({ DocumentDetailHeader: () => null }));
vi.mock("@/src/features/documents/ui/generate-flashcards-form", () => ({ GenerateFlashcardsForm: () => null }));
vi.mock("@/src/features/documents/ui/generate-quiz-form", () => ({ GenerateQuizForm: () => null }));
vi.mock("@/src/features/documents/ui/summary-editor", () => ({ SummaryEditor: () => null }));
vi.mock("@/src/features/documents/ui/update-document-form", () => ({ UpdateDocumentForm: () => null }));
vi.mock("@/src/features/documents/ui/pdf-selectable-viewer-lazy", () => ({ PdfSelectableViewer: () => null }));
vi.mock("@/src/features/study-partner/ui/widget/chat-widget", () => ({ ChatWidget: () => null }));
vi.mock("@/src/features/study-partner/ui/widget/ask-about-selection", () => ({ AskAboutSelection: () => null }));

import DocumentDetailPage from "@/app/(app)/documents/[documentId]/page";
import { generateSummaryAction } from "@/src/features/documents/actions/summaries";
import { buildDocumentGroundingContext } from "@/src/features/documents/server/grounding";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";
import {
  estimateGeneration,
  estimateSummary,
  regenerateAllEstimates,
  storedSourceSize,
  studySourceSize,
} from "@/src/features/usage/domain/estimates";
import { UsageProvider } from "@/src/features/usage/ui/usage-context";

const CHANGED = "The price changed. Check it and try again.";
const FILE_BYTES = 157_499;
const at = new Date("2026-12-24T00:00:00Z");
const words = (count: number) => Array.from({ length: count }, (_, index) => `word${index}`).join(" ");

const note = {
  id: "doc", title: "Biology", content: words(2_000), sourceType: "TEXT", ingestionStatus: "READY",
  storageBucket: null as string | null, storagePath: null as string | null,
  originalFileName: null as string | null, fileMimeType: null as string | null, fileSizeBytes: null as number | null, pageCount: null as number | null,
  extractedText: null as string | null, extractionStatus: DocumentExtractionStatus.PENDING as DocumentExtractionStatus,
  createdAt: at, updatedAt: at, collectionId: null, collection: null,
  summary: null as { id: string; content: string; model: string; generationCount: number } | null,
  flashcardSet: null, quizSet: null,
};
type Row = typeof note;

const pdf: Row = {
  ...note, content: words(40), storageBucket: "documents", storagePath: "owner/doc.pdf",
  originalFileName: "doc.pdf", fileMimeType: "application/pdf", fileSizeBytes: FILE_BYTES,
  extractedText: words(5_000), extractionStatus: DocumentExtractionStatus.READY,
  summary: { id: "summary", content: words(3_000), model: "m", generationCount: 1 },
};
const scan: Row = {
  ...pdf, content: "", extractedText: null, extractionStatus: DocumentExtractionStatus.INSUFFICIENT, summary: null,
};
const sources: Array<[string, Row]> = [["notes only", note], ["a readable PDF", pdf], ["a scanned PDF", scan],
  ["a PDF whose pages were counted", { ...pdf, pageCount: 141 }], ["a scan whose pages were counted", { ...scan, pageCount: 2 }]];

const contextOf = (row: Row) => buildDocumentGroundingContext(row, supabase);
const priceOf = async (row: Row) => estimateSummary(studySourceSize([await contextOf(row)])).credits;

const label = (name: string, credits: number) => `${name} · up to ${credits.toLocaleString("en-US")} credits`;

/** Opens the Summary tab, with this many credits left today. */
async function show(row: Row, remainingCredits = 1_000) {
  mocks.findDocument.mockResolvedValue(row);
  const page = await DocumentDetailPage({
    params: Promise.resolve({ documentId: "doc" }),
    searchParams: Promise.resolve({ view: "summary" }),
  });
  render(<UsageProvider initialUsage={{ remainingCredits } as UsageSnapshot}>{page}</UsageProvider>);
}

const button = () => screen.getByRole<HTMLButtonElement>("button", { name: /generate summary · up to/i });

const fetchMock = vi.fn();
let inputTokens: number;

/** Presses the button with a shown price, straight at the server. */
async function press(row: Row, quotedCredits?: string) {
  mocks.findDocument.mockResolvedValue(row);
  const form = new FormData();
  form.set("documentId", "doc");
  if (quotedCredits !== undefined) form.set("quotedCredits", quotedCredits);

  try {
    return { state: await generateSummaryAction({}, form), url: null };
  } catch (error) {
    if (error instanceof Redirected) return { state: null, url: error.message };
    throw error;
  }
}

function expectNothingRan() {
  expect(fetchMock).not.toHaveBeenCalled();
  expect(mocks.reserve).not.toHaveBeenCalled();
  expect(mocks.transaction).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  inputTokens = 1_000;
  fetchMock.mockImplementation(async () =>
    Response.json({
      candidates: [{ content: { parts: [{ text: "Overview\nText" }] } }],
      usageMetadata: { promptTokenCount: inputTokens, candidatesTokenCount: 200 },
    }));
  vi.stubGlobal("fetch", fetchMock);
  mocks.reserve.mockResolvedValue({ id: "entry" });
  mocks.settle.mockResolvedValue(true);
  mocks.release.mockResolvedValue(true);
  mocks.download.mockResolvedValue({
    data: { arrayBuffer: async () => new ArrayBuffer(FILE_BYTES) }, error: null,
  });
  mocks.transaction.mockImplementation(async (work: (tx: unknown) => unknown) =>
    work({ summary: { upsert: vi.fn() }, document: { update: vi.fn() }, progressEvent: { create: vi.fn() } }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(sources)("the price of summarising %s", (_, row) => {
  it("is the same from the row as from what the server builds", async () => {
    const page = estimateSummary(storedSourceSize({
      ...row,
      summary: row.summary?.content ?? null,
      hasPdf: Boolean(row.storageBucket && row.storagePath),
    }));
    const source = await contextOf(row);

    expect(page).toEqual(estimateSummary(studySourceSize([source])));
    // The hold it took before the price was shown, and in "Regenerate everything".
    expect(page).toEqual(estimateGeneration({ documents: [source], structured: false }));
    expect(regenerateAllEstimates(studySourceSize([source]), { summary: true, flashcards: 0, quiz: 0 }).summary)
      .toEqual(page);
  });

  it("is on the page's button, and is what the server holds", async () => {
    await show(row);
    const price = await priceOf(row);

    expect(button().textContent).toBe(label(row.summary ? "Regenerate summary" : "Generate summary", price));

    const form = new FormData(button().form!);
    expect(Object.fromEntries(form)).toEqual({ documentId: "doc", quotedCredits: String(price) });
    expect((await press(row, String(form.get("quotedCredits")))).url).toContain("notice=summary-");
    expect(mocks.reserve).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ estimatedCredits: price }));
  });
});

describe("pressing it", () => {
  it.each([undefined, "", "-5", "1e9x", "abc", "0"])("runs nothing for a shown price of %j", async (quote) => {
    expect((await press(note, quote)).state).toEqual({ message: CHANGED, quote: await priceOf(note) });
    expectNothingRan();
  });

  it("runs nothing when the price went up, and runs at that price or above", async () => {
    const price = await priceOf(note);

    expect((await press(note, String(price - 1))).state).toEqual({ message: CHANGED, quote: price });
    expectNothingRan();
    expect((await press(note, String(price))).url).toContain("notice=summary-generated");
    expect((await press(note, "999999")).url).toContain("notice=summary-generated");
    expect(mocks.reserve.mock.calls.map(([input]) => input.estimatedCredits)).toEqual([price, price]);
  });

  it("asks again when the pages were counted after the price was shown and it costs more now", async () => {
    await show(scan);
    const before = await priceOf(scan);
    const counted = { ...scan, pageCount: 40 };
    mocks.findDocument.mockResolvedValue(counted);
    await act(async () => { fireEvent.click(button()); });

    expect((await screen.findByRole("alert")).textContent).toBe(CHANGED);
    expect(await priceOf(counted)).toBeGreaterThan(before);
    expect(button().textContent).toBe(label("Generate summary", await priceOf(counted)));
    expectNothingRan();
  });

  it("takes the lower price when the count makes it cheaper, whatever was shown", async () => {
    const shown = await priceOf({ ...scan, pageCount: 40 });
    const counted = { ...scan, pageCount: 2 };
    inputTokens = 900_000;
    await press(counted, String(shown));

    const price = await priceOf(counted);
    expect(price).toBeLessThan(shown);
    expect(mocks.reserve).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ estimatedCredits: price }));
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ chargedCredits: price }));
  });

  it("never charges more than the price", async () => {
    const price = await priceOf(note);
    inputTokens = 900_000;
    await press(note, String(price));

    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ actualCredits: price, chargedCredits: price, inputTokens: 900_000 }),
    );
  });

  it("costs 0 when the summary can't be saved", async () => {
    mocks.transaction.mockRejectedValue(new Error("database down"));

    expect((await press(note, "999")).state!.message).toBe("Summary generation failed. Try again in a moment.");
    // The tokens and the Gemini request were still used.
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ actualCredits: 0, chargedCredits: 0, inputTokens: 1_000, geminiCalls: 1 }),
    );
  });

  it("costs 0 when the AI answers with nothing, and counts its Gemini request", async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({
        candidates: [{ content: { parts: [{ text: "" }] } }],
        usageMetadata: { promptTokenCount: inputTokens, candidatesTokenCount: 0 },
      }));

    expect((await press(note, "999")).state!.message).toBeTruthy();
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ actualCredits: 0, chargedCredits: 0, inputTokens: 1_000, geminiCalls: 1 }),
    );
  });

  it("puts the new price on the button when it went up", async () => {
    await show(note);
    const longer = { ...note, content: words(9_000) };
    mocks.findDocument.mockResolvedValue(longer);
    await act(async () => { fireEvent.click(button()); });

    expect((await screen.findByRole("alert")).textContent).toBe(CHANGED);
    expect(button().textContent).toBe(label("Generate summary", await priceOf(longer)));
    expectNothingRan();
  });
});

describe("the button", () => {
  it("is the page's main one the first time, and a quiet one after", async () => {
    await show(note);
    expect(button().className).toContain("bg-primary");
    cleanup();
    await show(pdf);
    expect(button().className).not.toContain("bg-primary");
  });

  it("can't be pressed for more credits than are left, and says why", async () => {
    const price = await priceOf(note);
    await show(note, price - 1);

    expect(button().disabled).toBe(true);
    const reason = document.getElementById(button().getAttribute("aria-describedby")!);
    expect(reason!.textContent).toBe(`This needs up to ${price} credits and you have ${price - 1} left today.`);
  });

  it("can be pressed for exactly what is left", async () => {
    await show(note, await priceOf(note));

    expect(button().disabled).toBe(false);
    expect(button().hasAttribute("aria-describedby")).toBe(false);
    expect(screen.queryByText(/left today/)).toBeNull();
  });
});
