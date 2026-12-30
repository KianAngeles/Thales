import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { AiProvider, type UsageFeature } from "@prisma/client";
import { wholeDayCredits } from "@/src/features/usage/domain/chat-message-price";
import { creditsFor, type UsageEstimate } from "@/src/features/usage/domain/credits";
import { geminiRefusalMessage, refusalFor, type GeminiRefusal } from "@/src/features/usage/domain/gemini-day";
import { RESERVATION_TTL_MS } from "@/src/features/usage/domain/limits";
import { readGoogleAi } from "@/src/features/usage/server/gemini-day";
import { withGeminiLimit } from "@/src/features/usage/server/gemini-limit";
import {
  openPeriod,
  readUsageSnapshot,
  releaseReservation,
  reserveCreditsWithEntry,
  settleReservation,
  sweepExpiredReservations,
} from "@/src/features/usage/server/period";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";
import { deadlineFrom, isOutOfTime, withDeadline } from "@/src/lib/ai/job-deadline";
import { env } from "@/src/lib/config/env";

// The unit of account is the turn, not the provider call. One chat message
// can legitimately be three calls — a Gemini attempt that fails, a Groq draft
// and a Groq reformat pass — and charging only the last of them would
// understate what the turn actually cost.
//
// AsyncLocalStorage is what lets the transport functions in gemini.ts and
// ai/providers.ts report what they spent without a context parameter being
// threaded through every generation chain between here and there.

type UsageAccumulator = {
  /**
   * Provider calls actually made. This, not the credit total, is what
   * decides whether a turn is settled or refunded: a very short call can
   * round to zero credits, and treating that as "nothing happened" would
   * leave its tokens and its Gemini requests out of the history.
   */
  calls: number;
  credits: number;
  inputTokens: number;
  outputTokens: number;
  geminiCalls: number;
  /** True once any call reported real counts rather than falling back. */
  measured: boolean;
  /** The provider whose output the user actually saw. */
  provider: AiProvider | null;
  model: string | null;
};

const usageContext = new AsyncLocalStorage<UsageAccumulator>();

/**
 * Why the gate refused.
 *
 * A turn can be refused for different reasons and they call for different
 * things from the student. Reporting all of them as
 * "your allowance is gone" sent someone with 291 of 1000 credits away to wait
 * nine hours for an allowance they had not spent — the request was simply
 * larger than what remained, and a smaller document would have worked.
 */
export type UsageLimitReason =
  /** Nothing left today. Waiting is the only remedy. */
  | "allowance"
  /** Credits remain, but fewer than this one request needs. */
  | "requestTooLarge"
  /**
   * Google's free requests, the student's share or the day's, which are a
   * separate dial from credits. Only for work Gemini alone can do; anything
   * else goes to the next provider. Its message is always given.
   */
  | "geminiRequests"
  /** Another turn is still holding the budget. Retrying works. */
  | "reserved";

/** Thrown by runMetered when the gate refuses. */
export class UsageLimitError extends Error {
  readonly snapshot: UsageSnapshot;
  readonly reason: UsageLimitReason;
  /** What the refused request would have held, for the `requestTooLarge` case. */
  readonly requiredCredits: number;

  constructor(
    snapshot: UsageSnapshot,
    // Defaulted so the existing callers and their tests keep the wording they
    // already assert on.
    reason: UsageLimitReason = "allowance",
    requiredCredits = 0,
    message = buildLimitMessage(snapshot, reason, requiredCredits),
  ) {
    super(message);
    this.name = "UsageLimitError";
    this.snapshot = snapshot;
    this.reason = reason;
    this.requiredCredits = requiredCredits;
  }
}

/**
 * Which of the gate's conditions turned this request away.
 *
 * Read from the snapshot rather than from the failed statement, which returns
 * no rows and so says nothing about why. The order matters: an exhausted
 * allowance is checked before an oversized request so that "nothing left" is
 * never reported as "too big".
 *
 * **This mirrors the predicate in `reserveCreditsWithEntry`, and is only
 * exhaustive while it does.** The final branch names the one term the earlier
 * checks did not account for, so a third condition added to that statement
 * without a branch here would be reported as a concurrent hold. The two are
 * edited together.
 */
export function resolveLimitReason(
  snapshot: UsageSnapshot,
  requiredCredits: number,
): UsageLimitReason {
  if (snapshot.remainingCredits <= 0) {
    return "allowance";
  }

  if (requiredCredits > snapshot.remainingCredits) {
    return "requestTooLarge";
  }

  // By elimination, and it is exhaustive rather than a guess.
  //
  // `remainingCredits` is `allowanceCredits - spentCredits`, so reaching here
  // means the request fits in the unspent allowance — yet the gate still
  // refused. The only term left in its predicate is
  // `reservedCredits`, so budget held by a turn still in flight is the only
  // thing that can have done it.
  //
  // Deriving it rather than reading it is what makes this correct under a
  // race. An earlier version passed the `reservedCredits` that `openPeriod`
  // read *before* the attempt; a turn taking the last of the budget in between
  // left that read saying zero and sent the student away to wait for a reset
  // that a retry seconds later would not have needed (#113 review).
  return "reserved";
}

export function isUsageLimitError(error: unknown): error is UsageLimitError {
  return error instanceof UsageLimitError;
}

export function formatResetDistance(resetsAt: string) {
  const remainingMs = new Date(resetsAt).getTime() - Date.now();

  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    return "shortly";
  }

  const minutes = Math.max(1, Math.round(remainingMs / 60_000));

  if (minutes < 60) {
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  }

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

function buildLimitMessage(
  snapshot: UsageSnapshot,
  reason: UsageLimitReason,
  requiredCredits: number,
) {
  const resets = formatResetDistance(snapshot.resetsAt);

  if (reason === "requestTooLarge") {
    // Both numbers, because the gap between them is the whole point: this is
    // the one case the student can act on without waiting, by choosing a
    // smaller document.
    return (
      `This request needs about ${requiredCredits.toLocaleString()} credits and ` +
      `you have ${snapshot.remainingCredits.toLocaleString()} left today. Try a ` +
      `shorter document, or wait ${resets} for your allowance to reset.`
    );
  }

  if (reason === "reserved") {
    return "Another AI request is still finishing. Try again in a moment.";
  }

  return `You have used your daily AI allowance. It resets in ${resets}.`;
}

/**
 * Reports what one provider call cost, from the counts the provider itself
 * returned.
 *
 * `measured: false` means the provider sent no usage block and the caller
 * supplied its own guess instead. Those are counted separately because the
 * share of them is the accuracy metric for the whole system.
 */
export function recordProviderUsage(input: {
  provider: AiProvider;
  model: string;
  inputTokens: number;
  outputTokens: number;
  measured: boolean;
}) {
  const accumulator = usageContext.getStore();

  if (!accumulator) {
    // Deliberately loud. A model call outside a metering context is a hole
    // in the allowance, and the failure is otherwise completely silent — the
    // feature works, the bar just never moves.
    const message = `[usage] ${input.provider} call was not metered. Wrap its entry point in runMetered().`;

    if (process.env.NODE_ENV === "development") {
      throw new Error(message);
    }

    console.error(message);
    return;
  }

  accumulator.calls += 1;
  accumulator.credits += creditsFor({
    provider: input.provider,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
  });
  accumulator.inputTokens += input.inputTokens;
  accumulator.outputTokens += input.outputTokens;

  if (input.provider === AiProvider.GEMINI) {
    accumulator.geminiCalls += 1;
  }

  if (input.measured) {
    accumulator.measured = true;
  }

  // Last writer wins: in a fallback chain the final call is the one that
  // produced the answer on screen.
  accumulator.provider = input.provider;
  accumulator.model = input.model;
}

/**
 * A turn that has passed the gate and is holding budget.
 *
 * Exists as a separate step from running it because the streaming chat route
 * has to answer with a clean 429 *before* it returns a ReadableStream — once
 * the stream is open the status line is already sent, and a refusal could
 * only be an error event inside a 200.
 */
export type MeteredTurn = {
  /** Runs the work with the transport layer reporting into this turn. */
  run: <T>(work: () => Promise<T>) => Promise<T>;
  /**
   * Charges what was spent and returns the fresh snapshot. Safe to call
   * twice; the second call is a no-op.
   *
   * `waive` is for a turn that left the student with nothing: it costs 0
   * credits, while its tokens and Gemini requests are still recorded.
   */
  settle: (options?: { waive?: boolean }) => Promise<UsageSnapshot>;
};

type MeteredTurnInput = {
  userId: string;
  timeZone: string | null | undefined;
  feature: UsageFeature;
  estimate: UsageEstimate;
  /**
   * Store the charge on the entry instead of what the providers used, so the
   * usage panel shows a capped turn at what it cost the student. Needed by a
   * turn that isn't a section Draft: the panel takes every absorbed
   * credit off that one feature (`adjustForAbsorbedCredits`). The real cost
   * stays in the "quote cap applied" log line.
   */
  storeChargedCredits?: boolean;
  /**
   * Only Gemini can do this turn (`needsGemini` in lib/ai/turn-attempts.ts), so
   * once its requests are used up it is refused here, before any hold. Without
   * it the chain still refuses by itself, once the work has started.
   */
  needsGemini?: { scannedPdf: boolean } | null;
  /**
   * What to say when the hold is more than a whole day, so that no reset would
   * help. Left out, the usual sentence asks the student to wait.
   */
  overWholeDay?: ((credits: number, wholeDay: number) => string) | undefined;
  /**
   * When the student's request began (`Date.now()`). The host counts from
   * there, so everything before the turn takes from the job's four minutes, and
   * so do earlier turns of the same request.
   */
  startedAt: number;
};

/**
 * Takes the hold, or throws UsageLimitError, or JobOutOfTimeError when the work
 * before it left too little time.
 *
 * The caller owns the settle and must run it from a `finally` — including
 * the case where the browser walked away mid-stream, since the route keeps
 * generating server side and the provider has already been paid.
 */
export async function beginMeteredTurn(input: MeteredTurnInput): Promise<MeteredTurn> {
  const deadline = deadlineFrom(input.startedAt);
  const hold = input.estimate.credits;
  await sweepExpiredReservations(input.userId);

  const [period, googleAi] = await Promise.all([
    openPeriod({ userId: input.userId, timeZone: input.timeZone }),
    // Only to skip Gemini early. Each request is counted, and refused, when it
    // is made, so a reading that is a moment old or missing does no harm.
    readGoogleAi(input.userId),
  ]);

  // First, because waiting for Google or for the reset changes nothing here.
  const wholeDay = wholeDayCredits(period.allowanceCredits);
  if (input.overWholeDay && hold > wholeDay) {
    throw new UsageLimitError(
      await readUsageSnapshot({ userId: input.userId, timeZone: input.timeZone }),
      "requestTooLarge",
      hold,
      input.overWholeDay(hold, wholeDay),
    );
  }

  const limitError = async (refusal: GeminiRefusal, scannedPdf: boolean) => new UsageLimitError(
    await readUsageSnapshot({ userId: input.userId, timeZone: input.timeZone }),
    "geminiRequests",
    0,
    geminiRefusalMessage({ ...refusal, scannedPdf, share: env.geminiStudentRequests, timeZone: input.timeZone }),
  );
  const refusalWhen = (scannedPdf: boolean) => googleAi && refusalFor(googleAi, scannedPdf);
  const refused = refusalWhen(false);
  const refuseGemini = refused
    ? async (scannedPdf: boolean): Promise<never> => {
        throw await limitError(refusalWhen(scannedPdf) ?? refused, scannedPdf);
      }
    : null;

  if (input.needsGemini && refusalWhen(input.needsGemini.scannedPdf)) {
    return refuseGemini!(input.needsGemini.scannedPdf);
  }

  const entry = await reserveCreditsWithEntry({
    entryId: randomUUID(),
    userId: input.userId,
    periodId: period.id,
    feature: input.feature,
    estimatedCredits: hold,
    reservationTtlMs: RESERVATION_TTL_MS,
  });

  if (!entry) {
    const snapshot = await readUsageSnapshot({
      userId: input.userId,
      timeZone: input.timeZone,
    });

    throw new UsageLimitError(
      snapshot,
      // The snapshot is read after the failure and is the only input: nothing
      // here carries a balance from before the attempt, which is what kept a
      // concurrent hold from being mistaken for a spent allowance.
      resolveLimitReason(snapshot, hold),
      hold,
    );
  }

  const accumulator: UsageAccumulator = {
    calls: 0,
    credits: 0,
    inputTokens: 0,
    outputTokens: 0,
    geminiCalls: 0,
    measured: false,
    provider: null,
    model: null,
  };

  let settlement: Promise<boolean> | undefined;

  return {
    run: (work) => withDeadline(deadline, () => usageContext.run(accumulator, () => withGeminiLimit(refuseGemini, work, {
      userId: input.userId,
      onlyGemini: false,
      openForScans: !refusalWhen(true),
      limitError,
    }))),
    settle: async ({ waive = false } = {}) => {
      if (waive && !settlement && accumulator.credits > 0) {
        // The entry will say 0, so the real cost is only here.
        console.info("[usage] turn waived", { entryId: entry.id, waivedCredits: accumulator.credits });
      }
      const cleanup = settlement ??= finalize(
        entry.id,
        period.id,
        // Zero on the entry too, not only as the charge: the breakdown takes
        // any difference between the two off section writing.
        waive ? { ...accumulator, credits: 0 } : accumulator,
        // Thales pays for whatever a turn uses above its hold.
        hold,
        input.storeChargedCredits ?? false,
      );
      if (!(await cleanup) && settlement === cleanup) {
        settlement = undefined;
      }

      return readUsageSnapshot({
        userId: input.userId,
        timeZone: input.timeZone,
      });
    },
  };
}

export type MeteredResult<T> = {
  value: T;
  /** Null when the work was done and charged but the balance couldn't be read. */
  usage: UsageSnapshot | null;
};

/**
 * Gates one turn, runs it, and charges what it actually cost. The shape every
 * caller wants except the streaming route.
 */
export async function runMetered<T>(
  input: MeteredTurnInput & {
    /** Work that throws has left the student with nothing, so it costs 0. */
    waiveOnFailure?: boolean;
  },
  work: () => Promise<T>,
): Promise<MeteredResult<T>> {
  const turn = await beginMeteredTurn(input);
  let value: T;

  try {
    value = await turn.run(work);
  } catch (error) {
    // A provider that refused before generating anything reported no usage,
    // so a rate-limited attempt costs the student nothing. One that failed
    // partway through has already spent whatever it spent, unless the caller
    // promised that a failure is free. A job that ran out of time always is:
    // the sentence the student reads says so.
    try {
      await turn.settle({ waive: input.waiveOnFailure || isOutOfTime(error) });
    } catch (snapshotError) {
      console.error("[usage] failed to read usage after cleanup:", snapshotError);
    }
    throw error;
  }

  try {
    return { value, usage: await turn.settle() };
  } catch (snapshotError) {
    // The work is done and charged. Throwing here would call it a failure, and
    // the student would pay for it again.
    console.error("[usage] failed to read usage after a charge:", snapshotError);
    return { value, usage: null };
  }
}

async function finalize(
  entryId: string,
  periodId: string,
  accumulator: UsageAccumulator,
  maximumCharge: number,
  storeChargedCredits: boolean,
) {
  const actualCredits = accumulator.credits;
  const chargedCredits = Math.min(actualCredits, maximumCharge);
  const cleanup = accumulator.calls > 0
    ? () => settleReservation({
      entryId,
      periodId,
      actualCredits: storeChargedCredits ? chargedCredits : actualCredits,
      chargedCredits,
      inputTokens: accumulator.inputTokens,
      outputTokens: accumulator.outputTokens,
      tokensMeasured: accumulator.measured,
      geminiCalls: accumulator.geminiCalls,
      provider: accumulator.provider,
      model: accumulator.model,
    })
    : () => releaseReservation({ entryId, periodId });

  for (const attempt of [1, 2]) {
    try {
      const transitioned = await cleanup();
      if (transitioned && chargedCredits < actualCredits) {
        // The uncapped usage. An entry that stores its charge has it nowhere
        // else, and the others don't say that they were capped.
        console.info("[usage] quote cap applied", { entryId, actualCredits, chargedCredits });
      }
      // A false transition means a previous attempt or the sweep won.
      return true;
    } catch (error) {
      // The SQL claims only RESERVED entries, so even an unknown commit
      // outcome is safe to repeat. The expiry sweep handles ongoing outages.
      if (attempt === 2) {
        console.error("[usage] failed to settle a metered turn:", error);
      }
    }
  }
  return false;
}
