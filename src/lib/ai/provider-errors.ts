import { PublicError } from "@/src/lib/errors";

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

  const match = /try again in\s+((?:\d+(?:\.\d+)?[hms]\s*)+)/i.exec(message);

  if (!match) {
    return null;
  }

  let seconds = 0;

  for (const [, amount, unit] of match[1].matchAll(/(\d+(?:\.\d+)?)([hms])/gi)) {
    const value = Number(amount);
    seconds += unit.toLowerCase() === "h" ? value * 3600 : unit.toLowerCase() === "m" ? value * 60 : value;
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

  if (status === 401 || status === 403) {
    return { ...base, kind: "auth" };
  }

  if (status === 402 || status === 404 || MODEL_GONE.test(message) || MODEL_GONE.test(code)) {
    return { ...base, kind: "model_unavailable" };
  }

  return { ...base, kind: "other" };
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

function describeOne(label: string, details: ProviderFailureDetails): string {
  switch (details.kind) {
    case "too_large":
      return details.tokenLimit && details.requestedTokens
        ? `${label} refused it as too large for its free tier (${details.requestedTokens.toLocaleString("en-US")} tokens against a ${details.tokenLimit.toLocaleString("en-US")}-token limit per request)`
        : `${label} refused it as too large for its free tier`;
    case "model_unavailable":
      return `${label}'s configured model is no longer available`;
    case "auth":
      return `${label} rejected its API key`;
    case "rate_limited":
      return `${label} is at its rate limit`;
    case "other":
      return `${label} did not answer`;
  }
}

function formatWait(seconds: number) {
  if (seconds < 90) {
    return `${Math.max(1, seconds)} seconds`;
  }

  const minutes = Math.ceil(seconds / 60);

  if (minutes < 90) {
    return `${minutes} minutes`;
  }

  return `${Math.round(minutes / 60)} hours`;
}

/**
 * One message for a chain where every attempt failed, chosen by what will fix
 * it.
 *
 * - Anything rate limited: a retry will work, so say when.
 * - Otherwise anything that merely failed to answer: a retry may work.
 * - Otherwise every refusal was too large or misconfigured, and the message
 *   says in so many words that waiting will not help. That is the case the
 *   old wording got backwards.
 */
export function providerChainError(
  failures: ProviderFailure[],
  subject: string,
): ProviderChainError {
  const described = failures.map(({ label, error }) => ({
    label,
    details: failureDetailsOf(error),
  }));

  const rateLimited = described.filter((entry) => entry.details.kind === "rate_limited");
  const other = described.filter((entry) => entry.details.kind === "other");
  const tooLarge = described.some((entry) => entry.details.kind === "too_large");
  const misconfigured =
    described.length > 0 &&
    described.every(
      (entry) =>
        entry.details.kind === "model_unavailable" || entry.details.kind === "auth",
    );
  const reasons = `${described
    .map((entry) => describeOne(entry.label, entry.details))
    .join("; ")}.`;

  if (rateLimited.length > 0) {
    const waits = rateLimited
      .map((entry) => entry.details.retryAfterSeconds)
      .filter((value): value is number => value !== null);
    const retryAfterSeconds = waits.length > 0 ? Math.min(...waits) : null;

    return new ProviderChainError(
      `The free AI models are busy — ${reasons} Nothing was saved. Try again in ${
        retryAfterSeconds === null ? "about a minute" : `about ${formatWait(retryAfterSeconds)}`
      }.`,
      { transient: true, retryAfterSeconds, tooLarge, misconfigured: false },
    );
  }

  if (other.length > 0) {
    return new ProviderChainError(
      `The AI models could not ${subject} just now — ${reasons} Nothing was saved. Try again in a moment.`,
      { transient: true, retryAfterSeconds: null, tooLarge, misconfigured: false },
    );
  }

  return new ProviderChainError(
    `No available AI model could ${subject} — ${reasons} Nothing was saved, and waiting will not change this.`,
    { transient: false, retryAfterSeconds: null, tooLarge, misconfigured },
  );
}
