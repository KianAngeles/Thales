import { geminiDayOpensAt } from "@/src/features/usage/domain/gemini-day";
import { isOutOfTime } from "@/src/lib/ai/job-deadline";
import { PublicError, redactDiagnostic, toMessage } from "@/src/lib/errors";

// Why a provider said no, kept rather than flattened into a sentence.
//
// Until this existed every refusal became `new Error(message)` and the chains
// told the student "they may all be rate limited — try again in a few
// minutes" whatever had actually happened. Three of the four real causes are
// not fixed by waiting:
//
// - **413, too large.** Groq's free tier refuses any single request over its
//   tokens-per-minute cap (8,000 for every schema-enforcing model). It sends a
//   `retry-after` header anyway; retrying the same request can never succeed.
// - **404 / 402, model unavailable.** A retired slug — OpenRouter removed
//   `openai/gpt-oss-20b:free` — or a paid model on a key with no credit.
// - **401 / 403, auth.** A rejected key.
//
// Only a 429 is the wait-and-retry case the old message described.

export type ProviderFailureKind =
  | "too_large"
  | "rate_limited"
  | "model_unavailable"
  | "auth"
  | "other";

export type ProviderFailureDetails = {
  kind: ProviderFailureKind;
  status: number | null;
  /** Seconds until a retry may succeed, when the provider said. */
  retryAfterSeconds: number | null;
  /** From a Groq TPM message: the cap, and what this request asked for. */
  tokenLimit: number | null;
  requestedTokens: number | null;
};

/** A provider refusal with the HTTP status and what it means. */
export class ProviderRequestError extends Error {
  readonly provider: string;
  readonly details: ProviderFailureDetails;

  constructor(provider: string, message: string, details: ProviderFailureDetails) {
    super(message);
    this.name = "ProviderRequestError";
    this.provider = provider;
    this.details = details;
  }
}

/**
 * Seconds from a `retry-after` header, or from the message itself.
 *
 * Groq writes "Please try again in 7.66s" or "in 1m2.5s" into the message as
 * well as the header; OpenRouter's upstream refusals sometimes carry only the
 * sentence. Rounded up — waiting 7 seconds for a 7.66-second window is a
 * second refusal.
 */
export function parseRetryAfter(
  header: string | null | undefined,
  message: string,
): number | null {
  const fromHeader = Number(header);

  if (header && Number.isFinite(fromHeader) && fromHeader >= 0) {
    return Math.ceil(fromHeader);
  }

  // Gemini says "Please retry in 38.2s".
  const match = /(?:try again|retry) in\s+((?:\d+(?:\.\d+)?(?:ms|[hms])\s*)+)/i.exec(message);

  if (!match) {
    return null;
  }

  let seconds = 0;

  for (const [, amount, unit] of match[1].matchAll(/(\d+(?:\.\d+)?)(ms|[hms])/gi)) {
    const value = Number(amount);
    seconds += value * { h: 3600, m: 60, s: 1, ms: 0.001 }[unit.toLowerCase() as "h" | "m" | "s" | "ms"];
  }

  return Math.ceil(seconds);
}

function parseTokenCounts(message: string) {
  const match = /Limit\s+(\d+),\s*(?:Used\s+\d+,\s*)?Requested\s+(\d+)/i.exec(message);

  return match
    ? { tokenLimit: Number(match[1]), requestedTokens: Number(match[2]) }
    : { tokenLimit: null, requestedTokens: null };
}

const MODEL_GONE =
  /model_not_found|does not exist|unavailable for free|no endpoints found|is not a valid model/i;

const BAD_KEY = /api key (?:not valid|expired|not found)/i;

/** What an HTTP refusal means, from the parts every provider returns. */
export function classifyProviderFailure(input: {
  status: number;
  message: string;
  code?: string | number | null;
  retryAfter?: string | null;
}): ProviderFailureDetails {
  const { status, message } = input;
  const code = input.code === undefined || input.code === null ? "" : String(input.code);
  const tokens = parseTokenCounts(message);
  const base = {
    status,
    retryAfterSeconds: null,
    tokenLimit: tokens.tokenLimit,
    requestedTokens: tokens.requestedTokens,
  };

  if (status === 413) {
    // Groq labels this `rate_limit_exceeded` and sends retry-after, which is
    // exactly why the status has to win over the code and the header.
    return { ...base, kind: "too_large" };
  }

  if (status === 429) {
    return {
      ...base,
      kind: "rate_limited",
      retryAfterSeconds: parseRetryAfter(input.retryAfter, message),
    };
  }

  // Gemini answers a bad key with a plain 400.
  if (status === 401 || status === 403 || (status === 400 && BAD_KEY.test(message))) {
    return { ...base, kind: "auth" };
  }

  if (status === 402 || status === 404 || MODEL_GONE.test(message) || MODEL_GONE.test(code)) {
    return { ...base, kind: "model_unavailable" };
  }

  return { ...base, kind: "other" };
}

function secondsUntil(moment: Date) {
  return Math.max(0, Math.ceil((moment.getTime() - Date.now()) / 1000));
}

/** Whether Google says the whole day is used up, and not only this minute. */
export function isDailyQuota(status: number, error: { details?: unknown } | undefined) {
  return status === 429 && /PerDay/i.test(JSON.stringify(error?.details ?? ""));
}

/** A Gemini refusal, typed, so a used-up quota or a bad key isn't read as no answer. */
export function geminiRequestError(
  response: Pick<Response, "status" | "headers">,
  error: { message?: string; details?: unknown } | undefined,
  fallback: string,
): ProviderRequestError {
  const message = error?.message || fallback;
  const details = classifyProviderFailure({
    status: response.status,
    message,
    retryAfter: response.headers.get("retry-after"),
  });

  // A spent daily quota still says "retry in 38s", which would only fail again.
  if (isDailyQuota(response.status, error)) {
    details.retryAfterSeconds = secondsUntil(geminiDayOpensAt(new Date()));
  }

  return new ProviderRequestError("Gemini", message, details);
}

/**
 * Gemini's requests are used up: Thales's own count refused, so nothing was
 * sent, or Google refused for the rest of its day (`google`). To a chain it is
 * one more AI that can't answer now; when it was the only one, the student
 * reads `limit`.
 */
export class GeminiLimitReached extends ProviderRequestError {
  /** The usage-limit error, with when to come back. */
  readonly limit: Error;

  constructor(opensAt: Date, limit: Error, google?: ProviderRequestError) {
    super("Gemini", google?.message ?? "Not asked: today's count is used up.", google?.details ?? {
      kind: "rate_limited",
      status: null,
      retryAfterSeconds: secondsUntil(opensAt),
      tokenLimit: null,
      requestedTokens: null,
    });
    this.name = "GeminiLimitReached";
    this.limit = limit;
  }
}

/** The details off anything a provider call threw. */
export function failureDetailsOf(error: unknown): ProviderFailureDetails {
  if (error instanceof ProviderRequestError) {
    return error.details;
  }

  // Timeouts, network failures, unreadable JSON, an empty reply: all worth a
  // retry, none of them diagnosable further from here.
  return {
    kind: "other",
    status: null,
    retryAfterSeconds: null,
    tokenLimit: null,
    requestedTokens: null,
  };
}

export type ProviderFailure = { label: string; error: unknown };

/**
 * Every provider in a chain refused. Public: the message was written for the
 * student, and says whether waiting will help.
 */
export class ProviderChainError extends PublicError {
  /** True when a later retry can succeed without anything being changed. */
  readonly transient: boolean;
  /** The soonest a retry may work, when any provider said. */
  readonly retryAfterSeconds: number | null;
  /** Whether any provider refused because the request was too big for it. */
  readonly tooLarge: boolean;
  /** True when every refusal was a configuration problem (model or key). */
  readonly misconfigured: boolean;

  constructor(
    message: string,
    options: {
      transient: boolean;
      retryAfterSeconds: number | null;
      tooLarge: boolean;
      misconfigured: boolean;
    },
  ) {
    super(message, options.transient ? "RATE_LIMITED" : "UNAVAILABLE");
    this.name = "ProviderChainError";
    this.transient = options.transient;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.tooLarge = options.tooLarge;
    this.misconfigured = options.misconfigured;
  }
}

/**
 * Why each provider refused, for the server log only. What the student reads
 * names no provider, so this is where the real reason has to be.
 */
export function logProviderFailures(tag: string, failures: ProviderFailure[]) {
  console.error(
    `[${tag}] provider failures:`,
    failures
      .map(({ label, error }) => {
        const { kind, status } = failureDetailsOf(error);
        const hint = kind === "model_unavailable"
          ? ` (set ${label.toUpperCase()}_*_MODEL to a current model)`
          : "";

        return `${label} [${kind}${status ? ` ${status}` : ""}]: ${redactDiagnostic(toMessage(error))}${hint}`;
      })
      .join(" | "),
  );
}

export const AI_UNREACHABLE = "Thales can't reach its AI right now. Nothing was saved. Please try again later.";

/**
 * Nobody is set up to do the work. The student reads the same words as for a
 * bad key; which keys are missing goes to the server log.
 */
export function aiNotSetUp(tag: string, keys = "GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY with a model") {
  console.error(`[${tag}] AI not set up: add ${keys}.`);

  return new ProviderChainError(AI_UNREACHABLE, {
    transient: false, retryAfterSeconds: null, tooLarge: false, misconfigured: true,
  });
}

export const AI_BUSY = "Thales is busy right now. Nothing was saved. Please come back in a little while.";

const LONG_WAIT_SECONDS = 90 * 60;

function busyMessage(waitSeconds: number | null) {
  if (waitSeconds === null) {
    return AI_BUSY;
  }

  // Rounded up: a student who comes back early is only refused again.
  if (waitSeconds >= LONG_WAIT_SECONDS) {
    return `Thales has used up its free AI for now. Nothing was saved. Come back in about ${Math.ceil(waitSeconds / 3600)} hours.`;
  }

  const minutes = Math.max(1, Math.ceil(waitSeconds / 60));

  return `Thales is busy right now. Nothing was saved. Come back in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

/**
 * One message for a chain where every attempt failed, chosen by what will fix
 * it, in words that name no provider and no technical reason.
 *
 * - Anything rate limited, or that merely failed to answer: come back later,
 *   and say when if it is known.
 * - Otherwise anything too large: waiting won't help, a smaller request will.
 * - Otherwise a retired model or a bad key, which only the owner can fix.
 *
 * Unless the only one asked was Gemini, and its requests are used up: then it
 * throws the usage-limit error, as when that is known before the turn. A job
 * that ran out of time says that instead of blaming an AI.
 */
export function providerChainError(failures: ProviderFailure[]): ProviderChainError {
  const [first] = failures;
  const outOfTime = failures.find(({ error }) => isOutOfTime(error));

  if (outOfTime) {
    throw outOfTime.error;
  }

  if (first?.error instanceof GeminiLimitReached && failures.every(({ error }) => error instanceof GeminiLimitReached)) {
    throw first.error.limit;
  }

  const details = failures.map(({ error }) => failureDetailsOf(error));
  const worthRetrying = details.filter(({ kind }) => kind === "rate_limited" || kind === "other");
  const tooLarge = details.some(({ kind }) => kind === "too_large");

  if (worthRetrying.length > 0) {
    const waits = worthRetrying
      .map((entry) => entry.retryAfterSeconds)
      .filter((value): value is number => value !== null);
    const retryAfterSeconds = waits.length > 0 ? Math.min(...waits) : null;
    // One AI being out for hours says nothing about another that only failed
    // to answer, so the student isn't sent away for the day.
    const mayBeSooner =
      retryAfterSeconds !== null &&
      retryAfterSeconds >= LONG_WAIT_SECONDS &&
      waits.length < worthRetrying.length;

    return new ProviderChainError(busyMessage(mayBeSooner ? null : retryAfterSeconds), {
      transient: true,
      retryAfterSeconds,
      tooLarge,
      misconfigured: false,
    });
  }

  return new ProviderChainError(
    tooLarge
      ? "This is too much for Thales to read in one go. Nothing was saved, and waiting won't help. Try a shorter document or fewer papers."
      : AI_UNREACHABLE,
    { transient: false, retryAfterSeconds: null, tooLarge, misconfigured: !tooLarge },
  );
}
