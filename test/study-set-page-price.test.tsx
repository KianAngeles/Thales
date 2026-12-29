// @vitest-environment jsdom

import { DocumentExtractionStatus } from "@prisma/client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The document page has to show the price the server will work out on the
// click, from the row alone. The real page, its query and its forms run here;
// the expected price comes from the context the server really builds.

const mocks = vi.hoisted(() => ({ findDocument: vi.fn() }));

vi.mock("@/src/lib/config/env", () => ({ env: { geminiApiKey: "fixture" }, isProduction: false }));
vi.mock("@/src/lib/db/client", () => ({ prisma: { document: { findFirst: mocks.findDocument } } }));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn(), useRouter: vi.fn(), usePathname: vi.fn() }));
vi.mock("@/src/server/auth/session", () => ({
  getOptionalOnboardedAppUser: async () => ({ id: "owner", timeZone: "UTC" }),
  requireOnboardedAppUser: async () => ({ id: "owner", timeZone: "UTC" }),
}));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferencesForCurrentUser: async () => ({}) }));
vi.mock("@/src/features/documents/server/collections", () => ({ listCollectionsForCurrentUser: async () => [] }));
vi.mock("@/src/features/documents/server/library", () => ({ getResearchUseCounts: async () => new Map() }));
vi.mock("@/src/features/study-partner/server/sessions", () => ({
  getLatestDocumentChatSessionForCurrentUser: async () => null,
}));
vi.mock("@/src/features/flashcards/actions/flashcards", () => ({ generateFlashcardsAction: vi.fn() }));
vi.mock("@/src/features/quizzes/actions/generate", () => ({ generateQuizAction: vi.fn() }));
vi.mock("@/src/features/documents/actions/regenerate", () => ({ checkRegenerateAction: vi.fn(), regeneratePartAction: vi.fn() }));
// Parts of the page that have nothing to do with a price.
vi.mock("@/src/ui/app/notice-toast", () => ({ NoticeToast: () => null }));
vi.mock("@/src/features/documents/ui/detail/delete-document-dialog", () => ({ DeleteDocumentDialog: () => null }));
vi.mock("@/src/features/documents/ui/generate-summary-form", () => ({ GenerateSummaryForm: () => null }));
vi.mock("@/src/features/documents/ui/summary-editor", () => ({ SummaryEditor: () => null }));
vi.mock("@/src/features/documents/ui/update-document-form", () => ({ UpdateDocumentForm: () => null }));
vi.mock("@/src/features/documents/ui/pdf-selectable-viewer-lazy", () => ({ PdfSelectableViewer: () => null }));
vi.mock("@/src/features/study-partner/ui/widget/chat-widget", () => ({ ChatWidget: () => null }));
vi.mock("@/src/features/study-partner/ui/widget/ask-about-selection", () => ({ AskAboutSelection: () => null }));

import DocumentDetailPage from "@/app/(app)/documents/[documentId]/page";
import { buildDocumentGroundingContext } from "@/src/features/documents/server/grounding";
import {
  regenerateAllPrice,
  studySetPrices,
  studySourceSize,
} from "@/src/features/usage/domain/estimates";

const FILE_BYTES = 900_000;
const at = new Date("2026-12-23T00:00:00Z");
const words = (count: number) => Array.from({ length: count }, (_, index) => `word${index}`).join(" ");

const note = {
  // Far longer than a real title, so that leaving it out changes the price.
  id: "doc", title: words(300), content: words(2_000), sourceType: "TEXT", ingestionStatus: "READY",
  storageBucket: null as string | null, storagePath: null as string | null,
  originalFileName: null as string | null, fileMimeType: null as string | null, fileSizeBytes: null as number | null, pageCount: null as number | null,
  extractedText: null as string | null, extractionStatus: DocumentExtractionStatus.PENDING as DocumentExtractionStatus,
  createdAt: at, updatedAt: at, collectionId: null, collection: null,
  summary: null as { id: string; content: string } | null,
  flashcardSet: null as object | null,
  quizSet: null as object | null,
};
type Row = typeof note;

const pdf: Row = {
  ...note, content: words(40), sourceType: "PDF",
  storageBucket: "documents", storagePath: "owner/doc.pdf", originalFileName: "doc.pdf", fileMimeType: "application/pdf",
  fileSizeBytes: FILE_BYTES, extractedText: words(5_000), extractionStatus: DocumentExtractionStatus.READY,
  summary: { id: "summary", content: words(3_000) },
};

type Select = Record<string, unknown>;

/** Only the columns a query asked for, so one it forgot is missing here too. */
function pick(row: unknown, select: Select): unknown {
  if (Array.isArray(row)) return row.map((item) => pick(item, select));
  if (row === null) return null;

  return Object.fromEntries(Object.entries(select).map(([key, wanted]) => {
    const value = (row as Select)[key];
    const nested = (wanted as { select?: Select }).select;
    return [key, nested ? pick(value, nested) : value];
  }));
}

const supabase = {
  storage: { from: () => ({ download: async () => ({ data: { arrayBuffer: async () => new ArrayBuffer(FILE_BYTES) }, error: null }) }) },
} as never;
const serverSize = async (row: Row) => studySourceSize([await buildDocumentGroundingContext(row as never, supabase)]);

const show = async (row: Row, view: string) => {
  mocks.findDocument.mockImplementation(async ({ select }: { select: Select }) => pick(row, select));
  render(await DocumentDetailPage({ params: Promise.resolve({ documentId: "doc" }), searchParams: Promise.resolve({ view }) }));
};

/** The price on the submit button for each number. */
function shown(label: string) {
  const labels = [["10", 10], ["20 · Recommended", 20], ["30", 30]] as const;

  return Object.fromEntries(labels.map(([name, count]) => {
    fireEvent.click(screen.getByRole("radio", { name }));
    const text = screen.getByRole("button", { name: new RegExp(`^${label} · up to`) }).textContent ?? "";
    return [count, Number(text.replace(/\D/g, ""))];
  }));
}

beforeEach(() => { mocks.findDocument.mockReset(); });
afterEach(cleanup);

describe.each([
  ["a note", note],
  ["a stored PDF", pdf],
  // Without its bucket the file can't be read, so the server prices the text.
  ["a PDF whose bucket is missing", { ...pdf, storageBucket: null }],
  ["a PDF whose text can't be read", { ...pdf, extractedText: null, extractionStatus: DocumentExtractionStatus.INSUFFICIENT }],
  ["a PDF whose pages were counted", { ...pdf, pageCount: 141 }],
  ["a big scan of a few pages", { ...pdf, extractedText: null, extractionStatus: DocumentExtractionStatus.INSUFFICIENT, pageCount: 2 }],
])("the price of %s", (_, row) => {
  it("is the server's own, for a quiz and for cards", async () => {
    const size = await serverSize(row);

    await show(row, "quiz");
    expect(shown("Generate quiz")).toEqual(studySetPrices(size, "quiz"));
    cleanup();
    await show(row, "flashcards");
    expect(shown("Generate flashcards")).toEqual(studySetPrices(size, "flashcards"));
  });
});

it("would differ if the page left out any part of a stored PDF", async () => {
  const price = async (row: Row) => studySetPrices(await serverSize(row), "quiz")[20];
  const whole = await price(pdf);

  expect(await price({ ...pdf, storageBucket: null })).not.toBe(whole);
  expect(await price({ ...pdf, summary: null })).not.toBe(whole);
  expect(await price({ ...pdf, extractedText: null })).not.toBe(whole);
  expect(await price({ ...pdf, pageCount: 141 })).not.toBe(whole);
});

describe("a document with a deck and a quiz", () => {
  const made = { model: "m", provider: "GEMINI", degradedGrounding: false, generationCount: 1 };
  const attempt = (index: number) => ({ id: `a${index}`, correctAnswers: 5, totalQuestions: 10, createdAt: at });
  const full: Row = {
    ...pdf,
    flashcardSet: {
      ...made, id: "deck",
      cards: Array.from({ length: 8 }, (_, index) => ({ id: `c${index}`, prompt: "p", answer: "a", dueAt: at, intervalDays: 0, lastReviewedAt: null })),
    },
    quizSet: {
      ...made, id: "quiz",
      questions: Array.from({ length: 12 }, (_, index) => ({ id: `q${index}`, editedAt: null })),
      // The page loads the newest 50, but every score is deleted.
      attempts: Array.from({ length: 50 }, (_, index) => attempt(index)),
      _count: { attempts: 63 },
    },
  };

  it("names everything a new quiz deletes, at the server's price", async () => {
    await show(full, "quiz");
    fireEvent.click(screen.getByRole("button", { name: "Regenerate quiz" }));

    expect(screen.getByText("This replaces your 12 questions and deletes 63 past scores.")).toBeTruthy();
    expect(shown("Replace quiz")).toEqual(studySetPrices(await serverSize(full), "quiz"));
  });

  it("names the cards a new deck replaces", async () => {
    await show(full, "flashcards");
    fireEvent.click(screen.getByRole("button", { name: "Regenerate flashcards" }));

    expect(screen.getByText("This replaces your 8 cards and their review progress.")).toBeTruthy();
    expect(shown("Replace flashcards")).toEqual(studySetPrices(await serverSize(full), "flashcards"));
  });

  it.each([null, 141])("shows the sum of its parts on Regenerate everything (pages counted: %s)", async (pageCount) => {
    const counted = { ...full, pageCount };
    await show(counted, "summary");
    fireEvent.click(screen.getByRole("button", { name: "More document actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Regenerate everything" }));

    const total = regenerateAllPrice(await serverSize(counted), { summary: true, flashcards: 8, quiz: 12 });
    expect(screen.getByRole("button", { name: `Regenerate everything · up to ${total.toLocaleString("en-US")} credits` })).toBeTruthy();
  });
});
