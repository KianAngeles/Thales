import "server-only";

import { randomUUID } from "node:crypto";
import { isOutOfTime } from "@/src/lib/ai/job-deadline";
import { isUsageLimitError } from "@/src/features/usage/server/meter";
import { FabricatedCitationError } from "@/src/features/research/domain/question";
import { BareCitationError } from "@/src/features/research/server/citation-validation";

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
export type PublicErrorCode =
  | "VALIDATION"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  /** Every AI provider refused, for reasons waiting will not fix. */
  | "UNAVAILABLE"
  /** Every AI provider refused, and at least one will accept a retry later. */
  | "RATE_LIMITED";

/** An exception whose message was deliberately written for an end user. */
export class PublicError extends Error {
  constructor(
    message: string,
    readonly code: PublicErrorCode,
  ) {
    super(message);
    this.name = "PublicError";
  }
}

// These product-authored typed errors predate PublicError. Direct identity is
// stable when production bundles minify class identifiers, while still
// preventing an arbitrary Error with a forged `name` from becoming public.
function isKnownPublicError(
  error: unknown,
): error is BareCitationError | FabricatedCitationError {
  return (
    error instanceof BareCitationError || error instanceof FabricatedCitationError
  );
}

export function redactDiagnostic(value: string) {
  return value
    .replace(/\b(?:AIza|sk-|gsk_)[A-Za-z0-9_-]{12,}\b/g, "[REDACTED_KEY]")
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(/:\/\/([^:@/\s]+):([^@/\s]+)@/g, "://$1:[REDACTED]@")
    .replace(
      /\b((?:[a-z0-9]+[_-])*(?:password|secret|token|api[_-]?key|key)(?:[_-][a-z0-9]+)*)\s*[=:]\s*[^\s,;]+/gi,
      "$1=[REDACTED]",
    );
}

function diagnosticFor(error: unknown) {
  if (!(error instanceof Error)) {
    return { value: redactDiagnostic(String(error)) };
  }

  return {
    name: error.name,
    message: redactDiagnostic(error.message),
    stack: error.stack ? redactDiagnostic(error.stack) : undefined,
    cause:
      error.cause instanceof Error
        ? {
            name: error.cause.name,
            message: redactDiagnostic(error.cause.message),
          }
        : undefined,
  };
}

/** Logs internal diagnostics without putting implementation details in a response. */
export function reportInternalError(error: unknown, context: string) {
  const correlationId = randomUUID();

  console.error("[server-error]", {
    correlationId,
    context,
    error: diagnosticFor(error),
  });

  return correlationId;
}

export function getErrorMessage(
  error: unknown,
  fallback: string,
  context = "request",
) {
  if (isUsageLimitError(error) || isOutOfTime(error)) {
    return error.message;
  }

  if (error instanceof PublicError || isKnownPublicError(error)) {
    return error.message;
  }

  reportInternalError(error, context);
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
