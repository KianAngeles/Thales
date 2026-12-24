import { AiProvider, DocumentExtractionStatus } from "@prisma/client";
import {
  maxGroundingChars,
  type AiDocumentContext,
} from "@/src/lib/ai/grounding/fallback";
import { getGroqProvider, getOpenRouterProvider } from "@/src/lib/ai/providers/index";
import {
  CHARS_PER_TOKEN,
  TOKENS_PER_PDF_PAGE,
} from "@/src/features/usage/domain/limits";
import {
  DEFAULT_CHAT_QUIZ_QUESTIONS,
  MAX_QUIZ_QUESTIONS,
  type QuizIntent,
} from "@/src/features/study-partner/domain/quiz-intent";
import { isGeminiConfigured } from "@/src/lib/ai/gemini/client";
import { estimatePdfPages, estimateUsage, type UsageEstimate } from "@/src/features/usage/domain/credits";
import {
  countReadableWords,
  keptStudySetCount,
  limitStudySetCount,
  type StudySetKind,
  type StudySetPrices,
} from "@/src/features/documents/domain/study-set-size";

// Turns the app's own inputs into the hold a turn needs before it runs.
//
// Everything here is derived from rows already fetched under a
// `where: { userId }` filter, or from the message the student just typed.
// Nothing a client could inflate or shrink reaches these numbers — the point
// of the hold is that it cannot be talked down from the browser.

/**
 * Whoever the chain will try first. Estimating against a provider that is
 * not configured would size holds for a model that never runs.
 */
function primaryProvider(): AiProvider {
  if (isGeminiConfigured()) {
    return AiProvider.GEMINI;
  }

  if (getGroqProvider()) {
    return AiProvider.GROQ;
  }

  if (getOpenRouterProvider()) {
    return AiProvider.OPENROUTER;
  }

  // Nothing is configured, so the turn is about to fail anyway. Estimating
  // against the priciest provider keeps the refusal on the safe side.
  return AiProvider.GEMINI;
}

/** The fixed prompt scaffolding every chat turn carries: rules, house-style example. */
const chatPromptOverheadChars = 2_400;

/** The ceiling the call that names a new chat is given. */
const chatTitleOutputTokens = 64;

/** Rules and section headings wrapped around generated study material. */
const generationPromptOverheadChars = 1_200;

/**
 * What one document's grounding actually costs, in characters.
 *
 * Both send paths agree, and the estimate used not to. `geminiSourceText` in
 * `pipelines/document-generation.ts` and `buildGeminiDocumentInput` in
 * `study-partner/server/chain.ts` each attach the stored extraction **only
 * when the PDF could not be fetched**, and run it through `truncateGrounding`
 * when they do. Pricing the whole extraction beside the PDF charged a hold for
 * text that is never transmitted: on a 200,000-character document that was two
 * thirds of the estimate, and it refused generations against an allowance the
 * student had not spent.
 *
 * The larger of the two rather than their sum, because they are alternatives
 * rather than additions — a Gemini call that fails over to a text-only
 * provider sends the capped extraction in place of the PDF, and the hold has
 * to survive that too.
 */
function groundingChars(extractedText: string, pdfPages: number) {
  const extraction = Math.min(extractedText.length, maxGroundingChars);

  return Math.max(extraction, pdfPages * TOKENS_PER_PDF_PAGE * CHARS_PER_TOKEN);
}

/** One document's share of a prompt, from a fetched context or a stored row. */
function textChars(input: {
  title: string;
  notes: string;
  summary?: string | null | undefined;
  extractedText: string;
  pdfPages: number;
}) {
  return (
    input.title.length +
    input.notes.length +
    (input.summary?.length ?? 0) +
    groundingChars(input.extractedText, input.pdfPages)
  );
}

function documentChars(document: AiDocumentContext | null | undefined) {
  if (!document) {
    return 0;
  }

  return textChars({
    ...document,
    pdfPages: document.file ? base64PdfPages(document.file.dataBase64.length) : 0,
  });
}

function base64PdfPages(base64Length: number) {
  // Base64 carries three bytes in every four characters.
  return estimatePdfPages({
    fileSizeBytes: Math.floor((base64Length * 3) / 4),
  });
}

/**
 * What a chat quiz can write, plus the chat's name.
 *
 * A named topic can pick a document other than the attached one, whose length
 * isn't known yet, so that turn is held for every question asked for.
 */
function chatQuizOutputTokens(
  intent: QuizIntent,
  document: AiDocumentContext | null | undefined,
) {
  const readableWords =
    intent.topic || !document ? null : studySourceSize([document]).readableWords;
  const count = limitStudySetCount(
    intent.questionCount ?? DEFAULT_CHAT_QUIZ_QUESTIONS,
    readableWords,
  );

  return studySetOutputTokens("quiz", count) + chatTitleOutputTokens;
}

export function estimateChatTurn(input: {
  message: string;
  history: Array<{ content: string }>;
  document?: AiDocumentContext | null | undefined;
  navigation?: string | undefined;
  /** A "quiz me" turn generates a whole quiz instead of answering. */
  quizIntent?: QuizIntent | null | undefined;
}): UsageEstimate {
  const historyChars = input.history.reduce(
    (total, entry) => total + entry.content.length,
    0,
  );
  const quizTokens = input.quizIntent
    ? chatQuizOutputTokens(input.quizIntent, input.document)
    : undefined;

  return estimateUsage({
    provider: primaryProvider(),
    promptChars:
      chatPromptOverheadChars +
      input.message.length +
      historyChars +
      (input.navigation?.length ?? 0) +
      documentChars(input.document),
    // The ceiling the chain actually passes, plus headroom for the title
    // call that closes a first turn. A quiz turn is sized by its questions.
    maxOutputTokens: quizTokens ?? 2_048,
    estimatedOutputTokens: quizTokens,
    // The PDF is already in `promptChars` via `groundingChars`, which picks it
    // or the extraction rather than charging for both.
    signals: {
      message: input.message,
      // No `requestedItems`, as in `estimateStudySet`: they are in the tokens.
      hasPdf: Boolean(input.document?.hasPdfSource),
    },
  });
}

/**
 * A call that builds its own prompt — a research synthesis or an outline — and
 * so can say exactly how long it is.
 *
 * `estimateGeneration` prices documents, and a research call has none: its
 * grounding is a source pack of cards. Passed `documents: []`, it reserved a
 * flat 1,200-character prompt and a 4,096-token answer against a request that
 * sends ~31,000 characters with an 8,192-token ceiling — a hold well under
 * half the charge, measured at 81 reserved against 189 spent (#101).
 * The hold is what refuses a run a student cannot afford, so one that low lets
 * the run start and leaves them charged past what they were told they had.
 */
export function estimatePromptGeneration(input: {
  promptChars: number;
  maxOutputTokens: number;
  estimatedOutputTokens?: number | undefined;
}): UsageEstimate {
  return estimateUsage({
    ...input,
    provider: primaryProvider(),
  });
}

/**
 * Saved study material — a summary, a deck, or a quiz. Structured output is
 * given the larger ceiling its call sites already use.
 */
export function estimateGeneration(input: {
  documents: Array<AiDocumentContext | null | undefined>;
  structured: boolean;
  quizIntent?: QuizIntent | null | undefined;
}): UsageEstimate {
  const promptChars = input.documents.reduce(
    (total, document) => total + documentChars(document),
    generationPromptOverheadChars,
  );

  return estimateUsage({
    provider: primaryProvider(),
    promptChars,
    maxOutputTokens: input.structured ? 4_096 : 2_048,
    // As above: `groundingChars` has already priced each document's PDF or its
    // extraction, whichever is larger.
    signals: {
      hasPdf: input.documents.some((document) => document?.hasPdfSource),
      documentCount: input.documents.length,
      requestedItems: input.quizIntent?.questionCount,
      maxRequestedItems: MAX_QUIZ_QUESTIONS,
    },
  });
}

/**
 * Output tokens one item costs. Measured on 2026-12-23 from 30-item sets on a
 * long source: 49.3 per card and 113.0 per question, reasoning tokens
 * included, each rounded up to the next 10.
 */
const OUTPUT_TOKENS_PER_ITEM: Record<StudySetKind, number> = {
  flashcards: 50,
  quiz: 120,
};

/** What a study set is priced from, known before anything is generated. */
export type StudySourceSize = {
  promptChars: number;
  hasPdf: boolean;
  documentCount: number;
  /** Notes plus extracted text, never the summary. Null: it can't be counted. */
  readableWords: number | null;
};

function documentWords(input: {
  notes: string;
  extractedText: string;
  extractionStatus: DocumentExtractionStatus;
  hasPdf: boolean;
}) {
  const extracted = input.extractionStatus === DocumentExtractionStatus.READY;

  // Gemini reads the PDF itself, so without an extraction the notes say
  // nothing about how much material there is.
  if (input.hasPdf && !extracted) {
    return null;
  }

  return (
    countReadableWords(input.notes) +
    (extracted ? countReadableWords(input.extractedText) : 0)
  );
}

export function studySourceSize(
  documents: Array<AiDocumentContext | null | undefined>,
): StudySourceSize {
  const present = documents.filter((document) => document != null);
  let readableWords: number | null = 0;

  for (const document of present) {
    const words: number | null =
      document.readableWords !== undefined
        ? document.readableWords
        : documentWords({ ...document, hasPdf: document.hasPdfSource });

    readableWords =
      words === null || readableWords === null ? null : readableWords + words;
  }

  return {
    promptChars: present.reduce(
      (total, document) => total + documentChars(document),
      generationPromptOverheadChars,
    ),
    hasPdf: present.some((document) => document.hasPdfSource),
    documentCount: present.length,
    readableWords,
  };
}

/**
 * The same size from a document's row, so the page can show a price without
 * downloading the PDF. It has to agree with `studySourceSize` on the context
 * the server builds, or the price would change between page and click.
 */
export function storedSourceSize(record: {
  title: string;
  content: string;
  summary: string | null;
  extractedText: string | null;
  extractionStatus: DocumentExtractionStatus;
  fileSizeBytes: number | null;
  hasPdf: boolean;
}): StudySourceSize {
  const extractedText = record.extractedText ?? "";
  // The server counts pages from the padded base64 it holds, so the length of
  // that is worked out here rather than using the file size as it is.
  const pdfPages =
    record.hasPdf && record.fileSizeBytes
      ? base64PdfPages(Math.ceil(record.fileSizeBytes / 3) * 4)
      : 0;

  return {
    promptChars:
      generationPromptOverheadChars +
      textChars({
        title: record.title,
        notes: record.content,
        summary: record.summary,
        extractedText,
        pdfPages,
      }),
    hasPdf: record.hasPdf,
    documentCount: 1,
    readableWords: documentWords({
      notes: record.content,
      extractedText,
      extractionStatus: record.extractionStatus,
      hasPdf: record.hasPdf,
    }),
  };
}

export function studySetOutputTokens(kind: StudySetKind, count: number) {
  return count * OUTPUT_TOKENS_PER_ITEM[kind];
}

/** The most a set of this size can cost: the hold, and the price on the button. */
export function estimateStudySet(input: {
  size: StudySourceSize;
  kind: StudySetKind;
  count: number;
}): UsageEstimate {
  const count = limitStudySetCount(input.count, input.size.readableWords);
  const outputTokens = studySetOutputTokens(input.kind, count);

  return estimateUsage({
    provider: primaryProvider(),
    promptChars: input.size.promptChars,
    // The ceiling is the estimate itself, so it is never clamped below it.
    maxOutputTokens: outputTokens,
    estimatedOutputTokens: outputTokens,
    // No `requestedItems`: the count is already in the output tokens, and
    // scoring it as complexity too would charge for it twice.
    signals: {
      hasPdf: input.size.hasPdf,
      documentCount: input.size.documentCount,
    },
  });
}

export function studySetPrices(size: StudySourceSize, kind: StudySetKind): StudySetPrices {
  const price = (count: number) => estimateStudySet({ size, kind, count }).credits;

  return { 10: price(10), 20: price(20), 30: price(30) };
}

/** The most a summary can cost: the hold, and the price on the button. */
export function estimateSummary(size: StudySourceSize): UsageEstimate {
  return estimateUsage({
    provider: primaryProvider(),
    promptChars: size.promptChars,
    maxOutputTokens: 2_048,
    signals: { hasPdf: size.hasPdf, documentCount: size.documentCount },
  });
}

/** What a document already has. 0 means there is no such set to rewrite. */
export type RegenerateAllParts = { summary: boolean; flashcards: number; quiz: number };

/**
 * The hold each step of "Regenerate everything" takes, null for a step that
 * won't run. Kept in one place with the price, so the two can't drift apart.
 */
export function regenerateAllEstimates(size: StudySourceSize, parts: RegenerateAllParts) {
  const set = (kind: StudySetKind, items: number) =>
    items > 0 ? estimateStudySet({ size, kind, count: keptStudySetCount(items) }) : null;

  return {
    summary: parts.summary ? estimateSummary(size) : null,
    flashcards: set("flashcards", parts.flashcards),
    quiz: set("quiz", parts.quiz),
  };
}

/** The most "Regenerate everything" can cost: the sum of its steps' holds. */
export function regenerateAllPrice(size: StudySourceSize, parts: RegenerateAllParts): number {
  return Object.values(regenerateAllEstimates(size, parts)).reduce(
    (total, estimate) => total + (estimate?.credits ?? 0),
    0,
  );
}
