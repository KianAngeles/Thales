import { DocumentExtractionStatus } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/src/lib/ai/gemini/client", () => ({ isGeminiConfigured: () => true }));
vi.mock("@/src/lib/ai/providers/index", () => ({
  getGroqProvider: () => null,
  getOpenRouterProvider: () => null,
}));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));

import {
  buildCollectionGroundingContext,
  type CollectionSourceDocument,
} from "@/src/features/documents/server/collection-grounding";
import { estimateUsage } from "@/src/features/usage/domain/credits";
import {
  estimateChatTurn,
  estimateGeneration,
  estimateStudySet,
  estimateSummary,
  regenerateAllPrice,
  regeneratePrices,
  storedSourceSize,
  studySetOutputTokens,
  studySetPrices,
  studySourceSize,
  type StudySourceSize,
} from "@/src/features/usage/domain/estimates";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";

const words = (count: number) => Array.from({ length: count }, (_, index) => `word${index}`).join(" ");

const note = (count: number): AiDocumentContext => ({
  title: "Note",
  notes: words(count),
  summary: null,
  hasPdfSource: false,
  extractionStatus: DocumentExtractionStatus.PENDING,
  extractedText: "",
});

const KINDS = ["flashcards", "quiz"] as const;

describe("studySourceSize", () => {
  it("counts notes plus extracted text, never the summary", () => {
    const size = studySourceSize([
      {
        ...note(60),
        summary: words(500),
        hasPdfSource: true,
        extractionStatus: DocumentExtractionStatus.READY,
        extractedText: words(80),
      },
    ]);

    expect(size.readableWords).toBe(140);
    expect(size.hasPdf).toBe(true);
    expect(size.documentCount).toBe(1);
  });

  it("adds the documents' words together", () => {
    expect(studySourceSize([note(60), note(80)]).readableWords).toBe(140);
  });

  it.each([
    DocumentExtractionStatus.INSUFFICIENT,
    DocumentExtractionStatus.FAILED,
    DocumentExtractionStatus.PENDING,
  ])("puts no limit on a scanned PDF (%s), with or without notes", (extractionStatus) => {
    for (const notes of ["", words(20)]) {
      const scan = { ...note(0), notes, hasPdfSource: true, extractionStatus };

      expect(studySourceSize([scan]).readableWords).toBeNull();
      expect(studySourceSize([note(60), scan]).readableWords).toBeNull();
    }
  });

  it("uses a count the context already carries, null included", () => {
    expect(studySourceSize([{ ...note(500), readableWords: 7 }]).readableWords).toBe(7);
    expect(studySourceSize([{ ...note(500), readableWords: null }]).readableWords).toBeNull();
  });
});

describe("a collection's words", () => {
  const stored = (
    id: string,
    overrides: Partial<CollectionSourceDocument> = {},
  ): CollectionSourceDocument => ({
    id,
    title: `Document ${id}`,
    content: "",
    storageBucket: null,
    storagePath: null,
    extractedText: null,
    extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
    pageCount: null,
    summary: null,
    ...overrides,
  });
  const pdf = { storageBucket: "documents", storagePath: "a.pdf" };

  const readableWords = async (documents: CollectionSourceDocument[]) => {
    const { source } = await buildCollectionGroundingContext(
      { name: "Biology" },
      documents,
      {} as never,
    );

    return studySourceSize([source]).readableWords;
  };

  const sixty = stored("a", { content: words(60) });
  const eighty = stored("b", {
    ...pdf,
    extractionStatus: DocumentExtractionStatus.READY,
    extractedText: words(80),
    summary: { content: words(400) },
  });

  it("is the total over its documents, without headings or summaries", async () => {
    expect(await readableWords([sixty, eighty])).toBe(140);
  });

  it("is unchanged by a scan nothing can be read from", async () => {
    expect(await readableWords([sixty, eighty, stored("c", pdf)])).toBe(140);
  });

  it("counts the notes of a scan that has them", async () => {
    const scanWithNotes = stored("c", { ...pdf, content: words(10) });

    expect(await readableWords([sixty, eighty, scanWithNotes])).toBe(150);
  });

  it("can't be counted when one document is read only through its summary", async () => {
    const summaryOnly = stored("c", { ...pdf, summary: { content: words(30) } });

    expect(await readableWords([sixty, eighty, summaryOnly])).toBeNull();
  });
});

describe("what a set costs", () => {
  const long = studySourceSize([note(2_000)]);

  it.each(KINDS)("rises with the count (%s)", (kind) => {
    for (const size of [long, studySourceSize([note(300)])]) {
      const prices = studySetPrices(size, kind);

      expect(prices[10]).toBeLessThan(prices[20]);
      expect(prices[20]).toBeLessThan(prices[30]);
      expect(prices[30]).toBe(estimateStudySet({ size, kind, count: 30 }).credits);
    }
  });

  it("is more for a quiz than for flashcards", () => {
    for (const count of [10, 20, 30]) {
      expect(estimateStudySet({ size: long, kind: "quiz", count }).credits).toBeGreaterThan(
        estimateStudySet({ size: long, kind: "flashcards", count }).credits,
      );
    }
  });

  it.each(KINDS)("is the price of 13 for a 134-word note (%s)", (kind) => {
    const size = studySourceSize([note(134)]);
    const prices = studySetPrices(size, kind);

    expect(prices[20]).toBe(prices[30]);
    expect(prices[30]).toBe(estimateStudySet({ size, kind, count: 13 }).credits);
    expect(prices[30]).toBeLessThan(studySetPrices(long, kind)[30]);
  });

  it("uses measured output tokens per item", () => {
    expect(studySetOutputTokens("flashcards", 30)).toBe(1_500);
    expect(studySetOutputTokens("quiz", 30)).toBe(3_600);
  });

  it.each(KINDS)("holds exactly the output of the limited count (%s)", (kind) => {
    const size = studySourceSize([note(134)]);

    expect(estimateStudySet({ size, kind, count: 30 }).outputTokens).toBe(
      studySetOutputTokens(kind, 13),
    );
    // Past the 4,096 ceiling of `estimateGeneration`, so nothing is clamped.
    const huge: StudySourceSize = { ...size, readableWords: null };
    expect(estimateStudySet({ size: huge, kind, count: 100 }).outputTokens).toBe(
      studySetOutputTokens(kind, 100),
    );
  });
});

describe("the page's price equals the server's", () => {
  // Not a multiple of three, so base64 padding is in play; large enough that
  // the pages outweigh the extraction.
  const bytes = 450_000;

  const expectSame = (
    record: Parameters<typeof storedSourceSize>[0],
    context: AiDocumentContext,
  ) => {
    const page = storedSourceSize(record);
    const server = studySourceSize([context]);

    expect(page).toEqual(server);

    for (const kind of KINDS) {
      expect(estimateStudySet({ size: page, kind, count: 20 }).credits).toBe(
        estimateStudySet({ size: server, kind, count: 20 }).credits,
      );
    }
  };

  const record = {
    title: "Thermodynamics",
    content: words(40),
    summary: "A short summary of the chapter.",
    extractedText: "x".repeat(40_000),
    extractionStatus: DocumentExtractionStatus.READY,
    fileSizeBytes: bytes,
    pageCount: null as number | null,
    hasPdf: true,
  };

  const context = (size: number): AiDocumentContext => ({
    title: record.title,
    notes: record.content,
    summary: record.summary,
    hasPdfSource: true,
    file: { mimeType: "application/pdf", dataBase64: Buffer.alloc(size).toString("base64") },
    extractionStatus: record.extractionStatus,
    extractedText: record.extractedText,
  });

  it("for a PDF", () => {
    expectSame(record, context(bytes));
  });

  it.each([1, 20, 141])("for a PDF of %i counted pages, whatever its size", (pageCount) => {
    expectSame({ ...record, pageCount }, { ...context(bytes), pageCount });
    expect(storedSourceSize({ ...record, extractedText: null, pageCount, fileSizeBytes: 1 }).promptChars)
      .toBe(storedSourceSize({ ...record, extractedText: null, pageCount, fileSizeBytes: 20_000_000 }).promptChars);
  });

  it("for a PDF whose size rounds up a page only once base64-padded", () => {
    // 1.5 pages less one byte: the raw size rounds to 1 page, the padded one to 2.
    for (const size of [67_499, 67_498, 157_499, 1_012_499]) {
      expectSame(
        { ...record, extractedText: "", fileSizeBytes: size },
        { ...context(size), extractedText: "" },
      );
    }
  });

  it("for a notes-only document", () => {
    const plain = {
      ...record,
      extractedText: null,
      extractionStatus: DocumentExtractionStatus.PENDING,
      fileSizeBytes: null,
      hasPdf: false,
    };

    expectSame(plain, {
      title: plain.title,
      notes: plain.content,
      summary: plain.summary,
      hasPdfSource: false,
      extractionStatus: plain.extractionStatus,
      extractedText: "",
    });
  });
});

describe("the count is charged once", () => {
  // A 10-page PDF with no notes, summary or extraction: Gemini reads the file.
  const size = studySourceSize([
    {
      title: "Ten pages",
      notes: "",
      summary: null,
      hasPdfSource: true,
      file: { mimeType: "application/pdf", dataBase64: Buffer.alloc(450_000).toString("base64") },
      extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
      extractedText: "",
    },
  ]);

  it.each(KINDS)("scores every count the same (%s)", (kind) => {
    const scores = [10, 20, 30].map(
      (count) => estimateStudySet({ size, kind, count }).complexityScore,
    );

    expect(new Set(scores).size).toBe(1);
  });

  it("prices a 10-page PDF", () => {
    expect(studySetPrices(size, "flashcards")).toEqual({ 10: 84, 20: 106, 30: 129 });
    expect(studySetPrices(size, "quiz")).toEqual({ 10: 115, 20: 169, 30: 223 });
  });
});

describe("the price of Regenerate everything", () => {
  const nothing = { summary: false, flashcards: 0, quiz: 0 };

  it("is the summary's usual hold for a summary", () => {
    const scan = {
      ...note(20),
      summary: "Saved summary.",
      hasPdfSource: true,
      file: { mimeType: "application/pdf", dataBase64: Buffer.alloc(450_000).toString("base64") },
    };

    for (const source of [note(134), note(9_000), scan]) {
      expect(regenerateAllPrice(studySourceSize([source]), { ...nothing, summary: true })).toBe(
        estimateGeneration({ documents: [source], structured: false }).credits,
      );
    }
  });

  it("adds up the parts there are, at their own size", () => {
    const size = studySourceSize([note(2_000)]);
    const cards = estimateStudySet({ size, kind: "flashcards", count: 8 }).credits;
    const questions = estimateStudySet({ size, kind: "quiz", count: 30 }).credits;

    expect(regenerateAllPrice(size, nothing)).toBe(0);
    expect(regenerateAllPrice(size, { ...nothing, flashcards: 8 })).toBe(cards);
    // Never above 30, however many questions were added by hand.
    expect(regenerateAllPrice(size, { summary: false, flashcards: 8, quiz: 45 })).toBe(cards + questions);
    expect(regenerateAllPrice(size, { ...nothing, flashcards: 1 })).toBe(
      estimateStudySet({ size, kind: "flashcards", count: 4 }).credits,
    );
  });
});

describe("the prices of the parts of Regenerate everything", () => {
  const parts = { summary: true, flashcards: 8, quiz: 12 };

  it("add up to the one price, and leave out what isn't there", () => {
    const size = studySourceSize([note(2_000)]);
    const prices = regeneratePrices(size, parts);

    expect(Object.keys(prices)).toEqual(["summary", "flashcards", "quiz"]);
    expect(prices.summary! + prices.flashcards! + prices.quiz!).toBe(regenerateAllPrice(size, parts));
    expect(regeneratePrices(size, { summary: false, flashcards: 0, quiz: 12 })).toEqual({ quiz: prices.quiz });
  });

  it("don't count the saved summary for the cards and the quiz, and never rise because of that", () => {
    const without = studySourceSize([note(2_000)]);
    const size = studySourceSize([{ ...note(2_000), summary: "s".repeat(30_000) }]);
    const prices = regeneratePrices(size, parts);

    expect(prices.flashcards).toBe(regeneratePrices(without, parts).flashcards);
    expect(prices.quiz).toBe(regeneratePrices(without, parts).quiz);
    expect(prices.summary).toBe(estimateSummary(size).credits);
    // Made by themselves, they still count it.
    expect(prices.flashcards).toBeLessThan(estimateStudySet({ size, kind: "flashcards", count: 8 }).credits);
    expect(prices.quiz).toBeLessThan(estimateStudySet({ size, kind: "quiz", count: 12 }).credits);
  });
});

describe("a chat turn's hold", () => {
  const turn = { history: [], document: note(2_000) };

  it("guard: is unchanged", () => {
    const { document } = turn;

    expect(estimateChatTurn({ ...turn, message: "explain why" })).toEqual(
      estimateUsage({
        provider: "GEMINI",
        promptChars: 2_400 + "explain why".length + document.title.length + document.notes.length,
        maxOutputTokens: 2_048,
        signals: { message: "explain why", hasPdf: false },
      }),
    );
  });
});
