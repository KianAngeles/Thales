import { AiProvider } from "@prisma/client";
import {
  maxGroundingChars,
  type AiDocumentContext,
} from "@/src/lib/ai/grounding/fallback";
import { getGroqProvider, getOpenRouterProvider } from "@/src/lib/ai/providers/index";
import {
  CHARS_PER_TOKEN,
  TOKENS_PER_PDF_PAGE,
} from "@/src/features/usage/domain/limits";
import { MAX_QUIZ_QUESTIONS, type QuizIntent } from "@/src/features/study-partner/domain/quiz-intent";
import { isGeminiConfigured } from "@/src/lib/ai/gemini/client";
import { estimatePdfPages, estimateUsage, type UsageEstimate } from "@/src/features/usage/domain/credits";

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
function groundingChars(document: AiDocumentContext | null | undefined) {
  if (!document) {
    return 0;
  }

  const extraction = Math.min(
    document.extractedText.length,
    maxGroundingChars,
  );

  return Math.max(
    extraction,
    documentPdfPages(document) * TOKENS_PER_PDF_PAGE * CHARS_PER_TOKEN,
  );
}

function documentChars(document: AiDocumentContext | null | undefined) {
  if (!document) {
    return 0;
  }

  return (
    document.title.length +
    document.notes.length +
    (document.summary?.length ?? 0) +
    groundingChars(document)
  );
}

function documentPdfPages(document: AiDocumentContext | null | undefined) {
  if (!document?.file) {
    return 0;
  }

  // Base64 carries three bytes in every four characters.
  return estimatePdfPages({
    fileSizeBytes: Math.floor((document.file.dataBase64.length * 3) / 4),
  });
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

  return estimateUsage({
    provider: primaryProvider(),
    promptChars:
      chatPromptOverheadChars +
      input.message.length +
      historyChars +
      (input.navigation?.length ?? 0) +
      documentChars(input.document),
    // The ceiling the chain actually passes, plus headroom for the title
    // call that closes a first turn.
    maxOutputTokens: 2_048,
    // The PDF is already in `promptChars` via `groundingChars`, which picks it
    // or the extraction rather than charging for both.
    signals: {
      message: input.message,
      hasPdf: Boolean(input.document?.hasPdfSource),
      requestedItems: input.quizIntent?.questionCount,
      maxRequestedItems: MAX_QUIZ_QUESTIONS,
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
 * sends ~31,000 characters with an 8,192-token ceiling — a hold roughly a
 * quarter of the charge, measured at 49 reserved against 189 spent (#101).
 * The hold is what refuses a run a student cannot afford, so one that low lets
 * the run start and leaves them charged past what they were told they had.
 */
export function estimatePromptGeneration(input: {
  promptChars: number;
  maxOutputTokens: number;
}): UsageEstimate {
  return estimateUsage({
    provider: primaryProvider(),
    promptChars: input.promptChars,
    maxOutputTokens: input.maxOutputTokens,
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
