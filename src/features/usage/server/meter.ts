import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { AiProvider, UsageEntryStatus, type UsageFeature } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { creditsFor, type UsageEstimate } from "@/src/features/usage/domain/credits";
import { RESERVATION_TTL_MS } from "@/src/features/usage/domain/limits";
import {
  openPeriod,
  readUsageSnapshot,
  releaseReservation,
  reserveCredits,
  settleReservation,
  sweepExpiredReservations,
} from "@/src/features/usage/server/period";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";

// The unit of account is the turn, not the provider call. One chat message
// can legitimately be four calls — a Gemini attempt that fails, a Groq draft,
// a Groq reformat pass, and a title — and charging only the last of them
// would understate what the turn actually cost.
//
// AsyncLocalStorage is what lets the transport functions in gemini.ts and
// ai/providers.ts report what they spent without a context parameter being
// threaded through every generation chain between here and there.

type UsageAccumulator = {
  /**
   * Provider calls actually made. This, not the credit total, is what
   * decides whether a turn is settled or refunded: a very short call can
   * round to zero credits, and treating that as "nothing happened" would
   * let it skip the Gemini request counter — the dial that matters most,
   * because that free tier is capped in requests rather than tokens.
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

/** Thrown by runMetered when the allowance is gone. */
export class UsageLimitError extends Error {
  readonly snapshot: UsageSnapshot;

  constructor(snapshot: UsageSnapshot) {
    super(buildLimitMessage(snapshot));
    this.name = "UsageLimitError";
    this.snapshot = snapshot;
  }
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

function buildLimitMessage(snapshot: UsageSnapshot) {
  return `You have used your daily AI allowance. It resets in ${formatResetDistance(
    snapshot.resetsAt,
  )}.`;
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
   */
  settle: () => Promise<UsageSnapshot>;
};

/**
 * Takes the hold, or throws UsageLimitError.
 *
 * The caller owns the settle and must run it from a `finally` — including
 * the case where the browser walked away mid-stream, since the route keeps
 * generating server side and the provider has already been paid.
 */
export async function beginMeteredTurn(input: {
  userId: string;
  timeZone: string | null | undefined;
  feature: UsageFeature;
  estimate: UsageEstimate;
}): Promise<MeteredTurn> {
  await sweepExpiredReservations(input.userId);

  const period = await openPeriod({
    userId: input.userId,
    timeZone: input.timeZone,
  });

  const reserved = await reserveCredits({
    periodId: period.id,
    credits: input.estimate.credits,
  });

  if (!reserved) {
    throw new UsageLimitError(
      await readUsageSnapshot({
        userId: input.userId,
        timeZone: input.timeZone,
      }),
    );
  }

  const entry = await prisma.usageEntry.create({
    data: {
      userId: input.userId,
      periodId: period.id,
      feature: input.feature,
      estimatedCredits: input.estimate.credits,
      expiresAt: new Date(Date.now() + RESERVATION_TTL_MS),
    },
    select: { id: true },
  });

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

  let settled = false;

  return {
    run: (work) => usageContext.run(accumulator, work),
    settle: async () => {
      if (!settled) {
        settled = true;
        await finalize(entry.id, period.id, input.estimate, accumulator);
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
  usage: UsageSnapshot;
};

/**
 * Gates one turn, runs it, and charges what it actually cost. The shape every
 * caller wants except the streaming route.
 */
export async function runMetered<T>(
  input: {
    userId: string;
    timeZone: string | null | undefined;
    feature: UsageFeature;
    estimate: UsageEstimate;
  },
  work: () => Promise<T>,
): Promise<MeteredResult<T>> {
  const turn = await beginMeteredTurn(input);

  try {
    const value = await turn.run(work);

    return { value, usage: await turn.settle() };
  } catch (error) {
    // A provider that refused before generating anything reported no usage,
    // so a rate-limited attempt costs the student nothing. One that failed
    // partway through has already spent whatever it spent.
    await turn.settle();
    throw error;
  }
}

async function finalize(
  entryId: string,
  periodId: string,
  estimate: UsageEstimate,
  accumulator: UsageAccumulator,
) {
  const spent = accumulator.calls > 0;

  try {
    if (spent) {
      await settleReservation({
        periodId,
        reservedCredits: estimate.credits,
        actualCredits: accumulator.credits,
        geminiCalls: accumulator.geminiCalls,
      });
    } else {
      await releaseReservation({ periodId, credits: estimate.credits });
    }

    await prisma.usageEntry.update({
      where: { id: entryId },
      data: {
        status: spent ? UsageEntryStatus.SETTLED : UsageEntryStatus.RELEASED,
        actualCredits: accumulator.credits,
        inputTokens: accumulator.inputTokens,
        outputTokens: accumulator.outputTokens,
        tokensMeasured: accumulator.measured,
        geminiCalls: accumulator.geminiCalls,
        provider: accumulator.provider,
        model: accumulator.model,
        settledAt: new Date(),
      },
    });
  } catch (error) {
    // Settling must never turn a good reply into a failed one. The hold is
    // left behind and the sweep reclaims it within the TTL.
    console.error("[usage] failed to settle a metered turn:", error);
  }
}
