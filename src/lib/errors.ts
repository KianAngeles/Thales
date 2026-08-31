import "server-only";

import { isUsageLimitError } from "@/src/features/usage/server/meter";

// The two error-to-message helpers that had been written six times between
// them, identical but for one string each.
//
// Four copies of `getErrorMessage` lived in the summary, flashcard, quiz, and
// study-partner actions; two copies of `toMessage` in the generation pipeline
// and the study-partner chain. Identical bodies, and the only thing that
// differed was the sentence at the end — which is a parameter, not a reason to
// fork a function.

/**
 * What to show a student when a generation failed.
 *
 * The allowance branch comes first deliberately. A usage limit is not a
 * failure the user should be told to retry — it is a specific, actionable
 * message the meter already wrote — and putting it after the generic
 * `Error` branch would let a rewording of the base message swallow it.
 *
 * @param fallback What to say when the error carries no usable message of its
 *   own. Named per feature because "try again" reads very differently under a
 *   half-built deck than under a summary.
 */
export function getErrorMessage(error: unknown, fallback: string) {
  if (isUsageLimitError(error)) {
    return error.message;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}

/**
 * The message off an unknown throw, for logging and for provider failures
 * that get reported rather than shown.
 *
 * Distinct from `getErrorMessage` because it knows nothing about usage limits
 * and has no user-facing fallback: callers here are recording which provider
 * failed and why, not deciding what a student reads.
 */
export function toMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
