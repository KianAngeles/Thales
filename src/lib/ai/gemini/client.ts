import "server-only";

import { env } from "@/src/lib/config/env";
import { AiProvider } from "@prisma/client";
import { recordProviderUsage } from "@/src/features/usage/server/meter";
import { DEFAULT_GEMINI_MODEL } from "@/src/lib/ai/gemini/model";

// Gemini's configuration and the two things every call here shares: the API
// key check, and reporting what a call actually cost.
//
// Split out of a 920-line gemini.ts that also held four prompt builders and
// six request pipelines. Those differ in prompt, response shape, and whether
// they stream; what they have in common is this file.


export const geminiApiKey = env.geminiApiKey?.trim();
export const geminiSummaryModel =
  env.geminiSummaryModel?.trim() || DEFAULT_GEMINI_MODEL;
export const geminiFlashcardModel =
  env.geminiFlashcardModel?.trim() || DEFAULT_GEMINI_MODEL;
export const geminiQuizModel =
  env.geminiQuizModel?.trim() || DEFAULT_GEMINI_MODEL;
export const geminiChatModel =
  env.geminiChatModel?.trim() || DEFAULT_GEMINI_MODEL;
// Research generations that return structured JSON and read no document: the
// R1 question coach, and the outline and critique passes after it.
export const geminiResearchModel =
  env.geminiResearchModel?.trim() || DEFAULT_GEMINI_MODEL;

// Gemini reports what a call actually cost here, on both the one-shot and
// the streamed endpoints. It used to be dropped on the floor by the
// response types below, which is why nothing in the app could see its own
// token consumption.
export type GeminiUsageMetadata = {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  // Billed like output even though it never reaches the reader. Every request
  // asks for as little thinking as its model allows (`model.ts`), which for
  // Gemini 3 isn't none.
  thoughtsTokenCount?: number;
};

/** `model` is the one that answered, when Google said. */
export function reportGeminiUsage(
  model: string,
  usage: GeminiUsageMetadata | undefined,
  fallback: { inputChars: number; outputChars: number },
) {
  const inputTokens = usage?.promptTokenCount;
  const outputTokens = usage?.candidatesTokenCount;
  const measured =
    typeof inputTokens === "number" && typeof outputTokens === "number";

  recordProviderUsage({
    provider: AiProvider.GEMINI,
    model,
    inputTokens: measured
      ? inputTokens
      : Math.ceil(fallback.inputChars / 4),
    outputTokens: measured
      ? outputTokens + (usage?.thoughtsTokenCount ?? 0)
      : Math.ceil(fallback.outputChars / 4),
    measured,
  });
}

/**
 * Counts a request that was made but never finished. It used up one of the
 * day's requests. No tokens are recorded, so it is never charged.
 */
export function reportUnfinishedGeminiRequest(model: string) {
  recordProviderUsage({ provider: AiProvider.GEMINI, model, inputTokens: 0, outputTokens: 0, measured: false });
}

export function isGeminiConfigured() {
  return Boolean(geminiApiKey);
}
