import { AiProvider } from "@prisma/client";
import {
  CHARS_PER_TOKEN,
  CREDIT_DIVISOR,
  INPUT_WEIGHT,
  OUTPUT_FILL,
  OUTPUT_WEIGHT,
  PDF_BYTES_PER_PAGE,
  TOKENS_PER_PDF_PAGE,
} from "@/src/features/usage/domain/limits";

// Pure arithmetic, no I/O, so the numbers behind the bar can be checked
// without a database or a provider.
//
// Two quantities live here and they are not the same thing:
//
//   estimate — computed before the call from prompt size and shape. It sizes
//              the hold that stops two simultaneous requests from both
//              slipping past the last of the allowance, and it is the most a
//              turn is charged, chat messages included.
//
//   actual   — computed after the call from the token counts the provider
//              itself reported. This is what is charged, up to the estimate.
//
// All three providers report real token counts on every path, streaming
// included, so most holds are replaced by a smaller charge within seconds.
// The complexity scoring below is kept deliberately small: it sizes a hold.

/**
 * How scarce a provider's tokens are relative to each other, which is not
 * the same as what they cost. Gemini leads because it is the only provider
 * that can read an uploaded PDF, so spending it on something another model
 * could have answered is the expensive mistake.
 */
const providerWeights: Record<AiProvider, number> = {
  [AiProvider.GEMINI]: 1,
  [AiProvider.GROQ]: 0.6,
  [AiProvider.OPENROUTER]: 0.4,
};

export function creditsFor(input: {
  provider: AiProvider;
  inputTokens: number;
  outputTokens: number;
}) {
  const weighted =
    input.inputTokens * INPUT_WEIGHT + input.outputTokens * OUTPUT_WEIGHT;

  return Math.max(
    0,
    Math.round((weighted * providerWeights[input.provider]) / CREDIT_DIVISOR),
  );
}

export function estimateTokensFromChars(chars: number) {
  return Math.ceil(Math.max(0, chars) / CHARS_PER_TOKEN);
}

/** The pages every price of a PDF uses: the saved count, or else a guess. */
export function estimatePdfPages(input: {
  pageCount?: number | null | undefined;
  fileSizeBytes?: number | null;
  extractionCharCount?: number | null;
}) {
  if (input.pageCount && input.pageCount > 0) {
    return input.pageCount;
  }

  if (input.extractionCharCount && input.extractionCharCount > 0) {
    // ~1,800 characters of body text per page is a closer read on a study
    // PDF than its byte size, which is dominated by embedded fonts and
    // images that cost nothing to tokenize.
    return Math.max(1, Math.round(input.extractionCharCount / 1800));
  }

  if (input.fileSizeBytes && input.fileSizeBytes > 0) {
    return Math.max(1, Math.round(input.fileSizeBytes / PDF_BYTES_PER_PAGE));
  }

  return 0;
}

export type ComplexitySignals = {
  /** The student's own words, when there are any. */
  message?: string | undefined;
  estimatedInputTokens: number;
  /** A PDF is in context for this turn. */
  hasPdf?: boolean | undefined;
  /** Documents fed to a collection-wide generation. */
  documentCount?: number | undefined;
  /** Items explicitly asked for, e.g. a 10-question quiz. */
  requestedItems?: number | undefined;
  maxRequestedItems?: number | undefined;
};

// Phrasings that reliably mean "work through this", not "recall this".
const reasoningPattern =
  /\b(compare|contrast|explain\s+why|step[-\s]by[-\s]step|walk\s+me\s+through|derive|prove|trade[-\s]?offs?|pros\s+and\s+cons|relationship\s+between)\b/i;

const codePattern = /```|\b(function|const|class|import|SELECT|def|async)\b/;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * A 0–10 read on how much work a request is likely to be.
 *
 * The keyword signals read text the student controls, so the score can be
 * talked down by rephrasing, which also lowers the most the turn is charged.
 * That is tolerable only because the score moves the price within the narrow
 * range below: the prompt's real size, which it can't touch, still counts.
 */
export function scoreComplexity(signals: ComplexitySignals) {
  let score = 0;

  // Size, log-scaled: the step from 500 to 1,000 tokens matters more than
  // the step from 20,000 to 20,500.
  score += clamp(Math.log2(Math.max(1, signals.estimatedInputTokens) / 500), 0, 3);

  if (signals.message) {
    if (reasoningPattern.test(signals.message)) {
      score += 2;
    }

    if (codePattern.test(signals.message)) {
      score += 1;
    }
  }

  if (signals.requestedItems && signals.maxRequestedItems) {
    score += clamp(signals.requestedItems / signals.maxRequestedItems, 0, 1) * 2;
  }

  if (signals.hasPdf) {
    score += 1;
  }

  if (signals.documentCount && signals.documentCount > 1) {
    score += clamp(signals.documentCount / 12, 0, 1);
  }

  return clamp(score, 0, 10);
}

export function complexityMultiplier(score: number) {
  return 0.8 + (clamp(score, 0, 10) / 10) * 0.8;
}

export type UsageEstimate = {
  credits: number;
  inputTokens: number;
  outputTokens: number;
  complexityScore: number;
};

/**
 * Sizes the hold for a turn that has not run yet.
 *
 * Use a request-specific output estimate when available. Otherwise use
 * a fraction of the ceiling passed to the provider.
 */
export function estimateUsage(input: {
  provider: AiProvider;
  promptChars: number;
  maxOutputTokens: number;
  estimatedOutputTokens?: number | undefined;
  pdfPages?: number | undefined;
  signals?: Omit<ComplexitySignals, "estimatedInputTokens"> | undefined;
}): UsageEstimate {
  const inputTokens =
    estimateTokensFromChars(input.promptChars) +
    (input.pdfPages ?? 0) * TOKENS_PER_PDF_PAGE;

  const outputTokens = Math.ceil(
    clamp(
      input.estimatedOutputTokens ?? input.maxOutputTokens * OUTPUT_FILL,
      0,
      input.maxOutputTokens,
    ),
  );

  const complexityScore = scoreComplexity({
    ...input.signals,
    estimatedInputTokens: inputTokens,
  });

  const base = creditsFor({
    provider: input.provider,
    inputTokens,
    outputTokens,
  });

  return {
    // At least one credit: a hold of zero would let an unbounded number of
    // requests through the gate at once.
    credits: Math.max(1, Math.round(base * complexityMultiplier(complexityScore))),
    inputTokens,
    outputTokens,
    complexityScore,
  };
}

/**
 * The percentage the bar shows: credits, the one limit that stops the app.
 *
 * Gemini's daily requests are not part of it. When they run out other
 * providers answer, so a bar at 100% would say "stopped" while replies still
 * arrive. Settings names that limit in words instead.
 */
export function usagePercent(input: {
  spentCredits: number;
  allowanceCredits: number;
}) {
  const share =
    input.allowanceCredits > 0 ? input.spentCredits / input.allowanceCredits : 0;

  return clamp(Math.round(share * 100), 0, 100);
}
