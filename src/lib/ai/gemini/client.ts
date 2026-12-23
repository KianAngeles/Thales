import "server-only";

import { geminiRequestError } from "@/src/lib/ai/provider-errors";
import { env } from "@/src/lib/config/env";
import { AiProvider } from "@prisma/client";
import { recordProviderUsage } from "@/src/features/usage/server/meter";

// Gemini's configuration and the two things every call here shares: the API
// key check, and reporting what a call actually cost.
//
// Split out of a 920-line gemini.ts that also held four prompt builders and
// six request pipelines. Those differ in prompt, response shape, and whether
// they stream; what they have in common is this file.


export const geminiApiKey = env.geminiApiKey?.trim();
export const geminiSummaryModel =
  env.geminiSummaryModel?.trim() || "gemini-2.5-flash";
export const geminiFlashcardModel =
  env.geminiFlashcardModel?.trim() || "gemini-2.5-flash";
export const geminiQuizModel =
  env.geminiQuizModel?.trim() || "gemini-2.5-flash";
export const geminiChatModel =
  env.geminiChatModel?.trim() || "gemini-2.5-flash";
// Research generations that return structured JSON and read no document: the
// R1 question coach, and the outline and critique passes after it.
export const geminiResearchModel =
  env.geminiResearchModel?.trim() || "gemini-2.5-flash";

// Gemini reports what a call actually cost here, on both the one-shot and
// the streamed endpoints. It used to be dropped on the floor by the
// response types below, which is why nothing in the app could see its own
// token consumption.
export type GeminiUsageMetadata = {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  // Billed like output even though it never reaches the reader. Every call
  // here sets thinkingBudget to 0, so it should be absent — counted anyway
  // so raising that budget later cannot quietly go unmetered.
  thoughtsTokenCount?: number;
};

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

/** Minimal single-shot text call, for short side tasks like naming a chat. */
export async function generateGeminiText(
  prompt: string,
  options: { temperature?: number; maxOutputTokens?: number } = {},
) {
  if (!geminiApiKey) {
    throw new Error("Gemini is not configured.");
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${geminiChatModel}:generateContent?key=${geminiApiKey}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: options.temperature ?? 0.3,
          maxOutputTokens: options.maxOutputTokens ?? 64,
          thinkingConfig: {
            thinkingBudget: 0,
          },
        },
      }),
      signal: AbortSignal.timeout(20_000),
    },
  );

  const payload = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: GeminiUsageMetadata;
    error?: { message?: string; details?: unknown };
  };

  if (!response.ok) {
    throw geminiRequestError(response, payload.error, "Gemini request failed.");
  }

  const text = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .join("")
    .trim();

  reportGeminiUsage(geminiChatModel, payload.usageMetadata, {
    inputChars: prompt.length,
    outputChars: text?.length ?? 0,
  });

  if (!text) {
    throw new Error("Gemini returned an empty response.");
  }

  return text;
}
