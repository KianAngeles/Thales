import { DocumentExtractionStatus } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Summaries, flashcards, quizzes and document chat on Groq's free tier — #95.
//
// Every one of them used to send up to 80 kB of extraction, about 20,000
// tokens, to a provider that refuses any single request over 8,000. Gemini is
// tried first and hid it; the failure appeared exactly when Gemini was rate
// limited, which is the only time the fallback exists for. And when it failed,
// the student was told to "try again in a few minutes" about a request that
// could never succeed.

const mocks = vi.hoisted(() => ({
  completeChat: vi.fn(),
  completeStructured: vi.fn(),
  getGroqProvider: vi.fn(),
  getOpenRouterProvider: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/lib/ai/providers/index", () => ({
  completeChat: mocks.completeChat,
  completeStructured: mocks.completeStructured,
  getGroqProvider: mocks.getGroqProvider,
  getOpenRouterProvider: mocks.getOpenRouterProvider,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  isGeminiConfigured: () => false,
  geminiFlashcardModel: "gemini-test",
  geminiQuizModel: "gemini-test",
  geminiSummaryModel: "gemini-test",
}));

import {
  resolveFallbackGrounding,
  type AiDocumentContext,
} from "@/src/lib/ai/grounding/fallback";
import { composeCollectionNotes } from "@/src/lib/ai/grounding/collection-notes";
import { groundingFor } from "@/src/lib/ai/grounding/provider-fit";
import {
  generateFlashcardsWithFallback,
  generateQuizWithFallback,
  generateSummaryWithFallback,
} from "@/src/lib/ai/pipelines/document-generation";
import {
  classifyProviderFailure,
  ProviderChainError,
  ProviderRequestError,
} from "@/src/lib/ai/provider-errors";
import {
  estimatePromptTokens,
  REQUEST_TOKEN_MARGIN,
} from "@/src/lib/ai/token-budget";

const GROQ_LIMIT = 8_000;

const groq = {
  id: "GROQ",
  label: "Groq",
  model: "groq-chat",
  structuredModel: "groq-structured",
  maxRequestTokens: GROQ_LIMIT,
};

/** A 40-page PDF's worth of extraction, with a reference list at the end. */
function fortyPages() {
  const page = (n: number) =>
    `Page ${n}. ${"Photosynthesis converts light energy into chemical energy stored in glucose. ".repeat(40)}`;
  const body = Array.from({ length: 40 }, (_, index) => page(index + 1)).join("\n\n");

  return `${body}\n\nReferences\n${"Author, A. (2020). A cited work. Journal, 1(2), 3-4.\n".repeat(80)}`;
}

function document(overrides: Partial<AiDocumentContext> = {}): AiDocumentContext {
  return {
    title: "Plant Biology",
    notes: "",
    summary: "A short saved summary.",
    fileName: "biology.pdf",
    hasPdfSource: true,
    file: undefined,
    extractionStatus: DocumentExtractionStatus.READY,
    extractedText: fortyPages(),
    ...overrides,
  };
}

function sentChars(messages: Array<{ content: string }>, schema?: object) {
  return (
    messages.reduce((total, message) => total + message.content.length, 0) +
    (schema ? JSON.stringify(schema).length : 0)
  );
}

beforeEach(() => {
  mocks.getGroqProvider.mockReturnValue(groq);
  mocks.getOpenRouterProvider.mockReturnValue(null);
});

describe("fitting the grounding to a character budget", () => {
  it("keeps a 40-page extraction within the budget, and says it is partial", () => {
    expect(fortyPages().length).toBeGreaterThan(80_000);

    const grounding = resolveFallbackGrounding(document(), { maxChars: 20_000 });

    expect(grounding.kind).toBe("text");
    if (grounding.kind !== "text") return;
    expect(grounding.text.length).toBeLessThanOrEqual(20_000);
    expect(grounding.partial).toBe(true);
    // The summary is short and already distilled, so it survives whole.
    expect(grounding.text).toContain("A short saved summary.");
    // The start and the end of the document, with the middle marked as gone.
    expect(grounding.text).toContain("Page 1.");
    expect(grounding.text).toContain("Page 40.");
    expect(grounding.text).toContain("were not included here");
    // The reference list goes first: it carries nothing a summary needs.
    expect(grounding.text).not.toContain("A cited work");
  });

  it("leaves a document that fits whole, and not partial", () => {
    const grounding = resolveFallbackGrounding(
      document({ extractedText: "Short lecture notes." }),
      { maxChars: 20_000 },
    );

    expect(grounding).toMatchObject({ kind: "text", partial: false });
    if (grounding.kind === "text") {
      expect(grounding.text).toContain("Short lecture notes.");
    }
  });

  it("fits notes that crowd out the extraction, as a collection quiz does", () => {
    // A collection puts every document into `notes`, with no extraction.
    const grounding = resolveFallbackGrounding(
      document({
        summary: null,
        notes: fortyPages(),
        extractedText: "",
        extractionStatus: DocumentExtractionStatus.PENDING,
      }),
      { maxChars: 20_000 },
    );

    expect(grounding.kind).toBe("text");
    if (grounding.kind !== "text") return;
    expect(grounding.text.length).toBeLessThanOrEqual(20_000);
    expect(grounding.partial).toBe(true);
  });

  it("changes nothing for a provider with no request cap", () => {
    const uncapped = resolveFallbackGrounding(document());
    const fitted = groundingFor(
      { label: "OpenRouter", maxRequestTokens: null },
      document(),
      uncapped,
      () => [],
    );

    expect(fitted).toBe(uncapped);
  });

  it("refuses up front, as too large, when the rest of the prompt leaves no room", () => {
    const huge = [{ role: "user" as const, content: "x".repeat(40_000) }];

    let thrown: unknown;

    try {
      groundingFor(groq, document(), resolveFallbackGrounding(document()), () => huge);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ProviderRequestError);
    expect((thrown as ProviderRequestError).details.kind).toBe("too_large");
  });
});

describe("review follow-ups", () => {
  it("sends a short document whole even when the room is under the minimum", () => {
    // A long chat leaves Groq 1,500 characters; a 400-character document
    // fits in that as it is, and refusing it as too large would be false.
    const short = document({
      summary: null,
      extractedText: "Chlorophyll absorbs red and blue light.",
    });
    const grounding = resolveFallbackGrounding(short);
    const promptOutsideGrounding = [
      { role: "user" as const, content: "x".repeat(25_200 - 1_500) },
    ];

    const fitted = groundingFor(groq, short, grounding, () => promptOutsideGrounding);

    expect(fitted).toBe(grounding);
  });

  it("keeps every document of a collection when fitting it", () => {
    // Document 2 ends in a reference list that falls in the second half of
    // the composite. Fitting the composite as one paper cut there, and
    // documents 3 to 5 vanished from a quiz meant to span all five.
    const documents = [1, 2, 3, 4, 5].map((n) => ({
      title: `Chapter ${n}`,
      text:
        n === 2
          ? `${"Cells divide by mitosis. ".repeat(900)}\nReferences\nAuthor, A. (2020). Title.`
          : `Chapter ${n} body. ${"Energy flows through ecosystems. ".repeat(300)}`,
    }));
    const collection = { name: "Biology", documents };
    const source = document({
      title: "Biology",
      summary: null,
      notes: composeCollectionNotes(collection, 72_000).notes,
      extractedText: "",
      extractionStatus: DocumentExtractionStatus.PENDING,
      collection,
    });

    const grounding = resolveFallbackGrounding(source, { maxChars: 20_000 });

    expect(grounding.kind).toBe("text");
    if (grounding.kind !== "text") return;
    expect(grounding.text.length).toBeLessThanOrEqual(20_000);
    expect(grounding.partial).toBe(true);
    for (const n of [1, 2, 3, 4, 5]) {
      expect(grounding.text).toContain(`=== Document ${n} of 5: "Chapter ${n}" ===`);
      expect(grounding.text).toContain(n === 2 ? "Cells divide" : `Chapter ${n} body.`);
    }
  });

  it("composes a collection the way it always has at the collection's own ceiling", () => {
    const { notes, truncated } = composeCollectionNotes(
      { name: "Set", documents: [{ title: "A", text: "Alpha." }, { title: "B", text: "Beta." }] },
      72_000,
    );

    expect(truncated).toBe(false);
    expect(notes).toContain('This is a study collection named "Set", containing 2 documents.');
    expect(notes).toContain('=== Document 1 of 2: "A" ===\nAlpha.');
    expect(notes).toContain('=== Document 2 of 2: "B" ===\nBeta.');
  });
});

describe("what reaches Groq", () => {
  // The acceptance line in #95: at or under maxRequestTokens × 0.9, by the
  // same conservative estimate the source-card fix budgets with.
  const ceiling = GROQ_LIMIT * REQUEST_TOKEN_MARGIN;

  it("a summary prompt fits the free tier", async () => {
    mocks.completeChat.mockResolvedValue("Overview\n- A summary.");

    const result = await generateSummaryWithFallback(document());

    const [, messages] = mocks.completeChat.mock.calls[0];
    expect(estimatePromptTokens(sentChars(messages))).toBeLessThanOrEqual(ceiling);
    expect(result.provider).toBe("GROQ");
  });

  it("a flashcard prompt fits, schema included", async () => {
    mocks.completeStructured.mockResolvedValue({
      cards: Array.from({ length: 6 }, (_, index) => ({
        prompt: `Q${index}`,
        answer: `A${index}`,
      })),
    });

    await generateFlashcardsWithFallback(document(), 8);

    const [, messages, options] = mocks.completeStructured.mock.calls[0];
    expect(
      estimatePromptTokens(sentChars(messages, options.schema)),
    ).toBeLessThanOrEqual(ceiling);
  });

  it("a quiz prompt fits, schema included", async () => {
    mocks.completeStructured.mockResolvedValue({
      questions: Array.from({ length: 5 }, (_, index) => ({
        prompt: `Q${index}`,
        choices: ["a", "b", "c", "d"],
        correctChoice: 0,
        explanation: "Because.",
      })),
    });

    await generateQuizWithFallback(document());

    const [, messages, options] = mocks.completeStructured.mock.calls[0];
    expect(
      estimatePromptTokens(sentChars(messages, options.schema)),
    ).toBeLessThanOrEqual(ceiling);
  });
});

describe("when every provider refuses", () => {
  it("does not tell the student to wait for a request that can never fit", async () => {
    mocks.completeChat.mockRejectedValue(
      new ProviderRequestError(
        "Groq",
        "Request too large",
        classifyProviderFailure({
          status: 413,
          message: "Limit 8000, Requested 9100",
        }),
      ),
    );

    const failure = await generateSummaryWithFallback(document()).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(ProviderChainError);
    expect((failure as ProviderChainError).tooLarge).toBe(true);
    expect((failure as Error).message).toContain("waiting will not change this");
    expect((failure as Error).message).not.toMatch(/few minutes/);
  });

  it("still says when waiting will help", async () => {
    mocks.completeChat.mockRejectedValue(
      new ProviderRequestError(
        "Groq",
        "Rate limited",
        classifyProviderFailure({
          status: 429,
          message: "Please try again in 20s",
        }),
      ),
    );

    const failure = await generateSummaryWithFallback(document()).catch(
      (error: unknown) => error,
    );

    expect((failure as ProviderChainError).transient).toBe(true);
    expect((failure as Error).message).toContain("Try again in about 20 seconds");
  });
});
