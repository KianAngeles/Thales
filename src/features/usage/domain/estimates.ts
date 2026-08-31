import { AiProvider } from "@prisma/client";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import { getGroqProvider, getOpenRouterProvider } from "@/src/lib/ai/providers/index";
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

function documentChars(document: AiDocumentContext | null | undefined) {
  if (!document) {
    return 0;
  }

  return (
    document.title.length +
    document.notes.length +
    (document.summary?.length ?? 0) +
    // Only sent when the provider cannot read the PDF itself, but the hold
    // has to cover the case where it is.
    document.extractedText.length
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
    pdfPages: documentPdfPages(input.document),
    signals: {
      message: input.message,
      hasPdf: Boolean(input.document?.hasPdfSource),
      requestedItems: input.quizIntent?.questionCount,
      maxRequestedItems: MAX_QUIZ_QUESTIONS,
    },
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

  const pdfPages = input.documents.reduce(
    (total, document) => total + documentPdfPages(document),
    0,
  );

  return estimateUsage({
    provider: primaryProvider(),
    promptChars,
    maxOutputTokens: input.structured ? 4_096 : 2_048,
    pdfPages,
    signals: {
      hasPdf: input.documents.some((document) => document?.hasPdfSource),
      documentCount: input.documents.length,
      requestedItems: input.quizIntent?.questionCount,
      maxRequestedItems: MAX_QUIZ_QUESTIONS,
    },
  });
}
