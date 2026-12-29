import "server-only";

import { claimGeminiRequest, closeGeminiDay, type GeminiClaim } from "@/src/features/usage/server/gemini-day";
import { geminiDayOpensAt } from "@/src/features/usage/domain/gemini-day";
import { geminiTurn, type GeminiTurn } from "@/src/features/usage/server/gemini-limit";
import { geminiApiKey } from "@/src/lib/ai/gemini/client";
import { isOutOfTime, requestSignal, requireTimeForRequest } from "@/src/lib/ai/job-deadline";
import { GeminiLimitReached, geminiRequestError, isDailyQuota } from "@/src/lib/ai/provider-errors";

// The only way anything reaches Gemini. Every request is counted here first, so
// no caller can forget to, and a retry is counted like any other. The address
// is in no other file (test/gemini-day.test.ts).

/** Counts the request, and returns whose it is and the day it was counted on. Throws when it may not be sent. */
async function claim(): Promise<{ turn: GeminiTurn; day: string }> {
  const turn = geminiTurn();

  if (!turn) {
    // The same hole `recordProviderUsage` shouts about, seen before the request
    // is made. There is no student to count it for, so it is not sent.
    const message = "[usage] GEMINI call was not metered. Wrap its entry point in runMetered().";

    console.error(message);
    throw new Error(message);
  }

  // Anything that can refuse for another reason goes here, before the claim: a
  // claim is never given back.
  requireTimeForRequest();

  let claimed: GeminiClaim;

  try {
    claimed = await claimGeminiRequest({ userId: turn.userId, onlyGemini: turn.onlyGemini });
  } catch (error) {
    // Uncounted, so unsent. To the chain this is an AI that didn't answer.
    console.error("[gemini] a request could not be counted, so it was not sent:", error);
    throw new Error("The request could not be counted, so it was not sent.");
  }

  if (!claimed.ok) {
    throw new GeminiLimitReached(claimed.opensAt, await turn.limitError(claimed, turn.onlyGemini));
  }

  return { turn, day: claimed.day };
}

/** Sends one request, counted first. Resolves with a response that is `ok`. */
export async function sendToGemini(input: {
  model: string;
  body: object;
  timeoutMs: number;
  /** What to say when Google refuses without a message. */
  failure: string;
  stream?: boolean;
}): Promise<Response> {
  const method = input.stream ? "streamGenerateContent?alt=sse&" : "generateContent?";
  const body = JSON.stringify(input.body);
  const askedAt = new Date();
  const { turn, day } = await claim();
  // After the claim, which takes time too.
  const signal = requestSignal(input.timeoutMs);

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${input.model}:${method}key=${geminiApiKey}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      signal,
    },
  );

  if (response.ok) {
    return response;
  }

  // The body may not be valid JSON; the status still says what happened.
  const payload = (await response.json().catch((error: unknown) => {
    if (isOutOfTime(error)) throw error;
    return null;
  })) as { error?: { message?: string; details?: unknown } } | null;

  const refused = geminiRequestError(response, payload?.error, input.failure);

  if (!isDailyQuota(response.status, payload?.error)) {
    throw refused;
  }

  // The day of the claim: midnight in California may have passed since.
  await closeGeminiDay(day).catch((error: unknown) => {
    console.error("[gemini] the used-up day could not be closed:", error);
  });

  const opensAt = geminiDayOpensAt(askedAt);
  const limit = await turn.limitError({ reason: "day", opensAt }, turn.onlyGemini).catch((error: unknown) => {
    console.error("[gemini] the student's refusal could not be written:", error);
    return null;
  });

  throw limit ? new GeminiLimitReached(opensAt, limit, refused) : refused;
}
