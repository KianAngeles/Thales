import "server-only";

import { cache } from "react";
import { Prisma, UsageEntryStatus, UsageFeature } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { getZonedDayKey, resolveTimeZone } from "@/src/lib/time/zone";
import { usagePercent } from "@/src/features/usage/domain/credits";
import {
  DEFAULT_ALLOWANCE_CREDITS,
  DEFAULT_GEMINI_REQUEST_ALLOWANCE,
  resolveUsageBand,
} from "@/src/features/usage/domain/limits";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";

type ReservedUsageEntry = { id: string };

// Everything here writes through a single self-contained SQL statement.
// DATABASE_URL points at Supabase's transaction pooler, where no session
// outlives a statement: pg_advisory_lock and interactive transactions are
// both unsafe there. A conditional UPDATE needs neither, which is what makes
// the gate correct under concurrency rather than merely usually right.

/**
 * The offset in force at a given instant, found by reading the wall clock in
 * the zone and reinterpreting those fields as if they were UTC.
 */
function getZoneOffsetMs(instant: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);

  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");

  // Some ICU builds render midnight as hour 24 of the previous day.
  const hour = read("hour") % 24;

  const asIfUtc = Date.UTC(
    read("year"),
    read("month") - 1,
    read("day"),
    hour,
    read("minute"),
    read("second"),
  );

  return asIfUtc - instant.getTime();
}

/** The UTC instant of the next local midnight. */
export function getPeriodEnd(now: Date, timeZone: string) {
  const [year, month, day] = getZonedDayKey(now, timeZone)
    .split("-")
    .map(Number) as [number, number, number];

  const wallClockMidnight = Date.UTC(year, month - 1, day + 1, 0, 0, 0);

  // Two passes: the first uses the offset at the wrong instant, the second
  // uses the offset at the answer the first produced. That settles the case
  // where a DST change falls between them.
  const first = new Date(
    wallClockMidnight - getZoneOffsetMs(new Date(wallClockMidnight), timeZone),
  );

  return new Date(wallClockMidnight - getZoneOffsetMs(first, timeZone));
}

export type OpenPeriod = {
  id: string;
  dayKey: string;
  periodEnd: Date;
  allowanceCredits: number;
  geminiRequestAllowance: number;
  spentCredits: number;
  reservedCredits: number;
  geminiRequests: number;
};

const periodSelect = {
  id: true,
  dayKey: true,
  periodEnd: true,
  allowanceCredits: true,
  geminiRequestAllowance: true,
  spentCredits: true,
  reservedCredits: true,
  geminiRequests: true,
} as const;

/**
 * Reads the user's live period, if they still have one.
 *
 * Earliest-ending rather than furthest. A user should only ever have one live
 * period, but two can exist: rows minted by the old zone-change behaviour, or a
 * race between two requests at the moment a day rolls over. In both cases the
 * earlier-ending row is the one that has actually been spent from, and picking
 * it means a second row can never be used to escape the first.
 */
function findLivePeriod(userId: string, now: Date) {
  return prisma.usagePeriod.findFirst({
    where: { userId, periodEnd: { gt: now } },
    orderBy: { periodEnd: "asc" },
    select: periodSelect,
  });
}

/**
 * The current period for a user, created on first use.
 *
 * There is no scheduler in this app — the widget sweep set that precedent —
 * so a new day is simply a key that does not exist yet.
 *
 * A period is opened only when the user has none still running. That, and not
 * the local date, is what decides: the profile time zone chooses when a day
 * ends, but it may never end one early. Without that rule a user who had spent
 * the day's allowance could pick a zone whose local date is already tomorrow,
 * miss the `userId_dayKey` unique key, and mint a second full allowance —
 * eastward across the date line at any hour, and the allowance moves with it.
 * Comparing against `now` instead of against the candidate's own `periodEnd`
 * closes that in both directions.
 *
 * The read happens before the write, so an abusive zone change no longer
 * leaves a junk row behind either.
 */
export async function openPeriod(input: {
  userId: string;
  timeZone: string | null | undefined;
}): Promise<OpenPeriod> {
  const now = new Date();
  const live = await findLivePeriod(input.userId, now);

  if (live) {
    return live;
  }

  const timeZone = resolveTimeZone(input.timeZone);
  const dayKey = getZonedDayKey(now, timeZone);

  const period = await prisma.usagePeriod.upsert({
    where: {
      userId_dayKey: { userId: input.userId, dayKey },
    },
    // An existing period is never rewritten: its allowance may have been
    // raised by hand, and its periodEnd is the reset time the user was
    // already shown.
    update: {},
    create: {
      userId: input.userId,
      dayKey,
      periodEnd: getPeriodEnd(now, timeZone),
      allowanceCredits: DEFAULT_ALLOWANCE_CREDITS,
      geminiRequestAllowance: DEFAULT_GEMINI_REQUEST_ALLOWANCE,
    },
    select: periodSelect,
  });

  // Two requests can reach the upsert together when a day rolls over. Each is
  // safe on its own — the unique key settles it — but a zone change landing
  // between them can leave two keys. Re-reading collapses that to the same one
  // answer every caller gets.
  return (await findLivePeriod(input.userId, now)) ?? period;
}

/**
 * Hands back holds whose turn never finished — a crash between reserving and
 * settling would otherwise keep a slice of the day's allowance locked away
 * until midnight. Called opportunistically, like sweepExpiredWidgetSessions.
 */
export async function sweepExpiredReservations(userId: string) {
  const expired = await prisma.usageEntry.findMany({
    where: {
      userId,
      status: UsageEntryStatus.RESERVED,
      expiresAt: { lt: new Date() },
    },
    select: { id: true, periodId: true, estimatedCredits: true },
  });

  if (expired.length === 0) {
    return 0;
  }

  await prisma.usageEntry.updateMany({
    where: { id: { in: expired.map((entry) => entry.id) } },
    data: { status: UsageEntryStatus.EXPIRED, settledAt: new Date() },
  });

  // Grouped, so a user with several orphans in one period costs one
  // statement rather than one per entry.
  const byPeriod = new Map<string, number>();

  for (const entry of expired) {
    byPeriod.set(
      entry.periodId,
      (byPeriod.get(entry.periodId) ?? 0) + entry.estimatedCredits,
    );
  }

  for (const [periodId, credits] of byPeriod) {
    await releaseReservation({ periodId, credits });
  }

  return expired.length;
}

/**
 * Takes the hold, or refuses.
 *
 * One statement, so two requests arriving together cannot both pass a check
 * only one of them has room for. Returning no row is the refusal.
 */
export async function reserveCredits(input: {
  periodId: string;
  credits: number;
}): Promise<OpenPeriod | null> {
  const rows = await prisma.$queryRaw<OpenPeriod[]>(Prisma.sql`
    UPDATE "UsagePeriod"
       SET "reservedCredits" = "reservedCredits" + ${input.credits},
           "updatedAt" = now()
     WHERE "id" = ${input.periodId}
       AND "spentCredits" + "reservedCredits" + ${input.credits} <= "allowanceCredits"
       AND "geminiRequests" < "geminiRequestAllowance"
    RETURNING "id", "dayKey", "periodEnd", "allowanceCredits",
              "geminiRequestAllowance", "spentCredits", "reservedCredits",
              "geminiRequests"
  `);

  return rows[0] ?? null;
}

/**
 * Takes a hold and creates the row that owns it in one database statement.
 *
 * The CTE is the compensation strategy: PostgreSQL rolls the UPDATE back if
 * the INSERT fails, so there is never a reserved balance without an entry for
 * the expiry sweep to find. One statement also works through Supabase's
 * transaction pooler and serializes competing allowance checks on the period
 * row without an interactive transaction or session lock. The dependent,
 * materialized reservation CTE reads clock_timestamp() only after that update
 * returns, so time spent waiting for the period-row lock does not consume TTL.
 */
export async function reserveCreditsWithEntry(input: {
  entryId: string;
  userId: string;
  periodId: string;
  feature: UsageFeature;
  estimatedCredits: number;
  reservationTtlMs: number;
}): Promise<ReservedUsageEntry | null> {
  const rows = await prisma.$queryRaw<ReservedUsageEntry[]>(Prisma.sql`
    WITH reserved AS (
      UPDATE "UsagePeriod"
         SET "reservedCredits" = "reservedCredits" + ${input.estimatedCredits},
             "updatedAt" = now()
       WHERE "id" = ${input.periodId}
         AND "spentCredits" + "reservedCredits" + ${input.estimatedCredits} <= "allowanceCredits"
         AND "geminiRequests" < "geminiRequestAllowance"
      RETURNING "id"
    ), reservation AS MATERIALIZED (
      SELECT reserved."id", clock_timestamp() AS "createdAt"
        FROM reserved
    )
    INSERT INTO "UsageEntry" (
      "id", "userId", "periodId", "feature", "status",
      "estimatedCredits", "expiresAt", "createdAt"
    )
    SELECT ${input.entryId}, ${input.userId}, reservation."id",
           ${input.feature}::"UsageFeature", 'RESERVED'::"UsageEntryStatus",
           ${input.estimatedCredits},
           reservation."createdAt" + (${input.reservationTtlMs} * interval '1 millisecond'),
           reservation."createdAt"
      FROM reservation
    RETURNING "id"
  `);

  return rows[0] ?? null;
}

/** Gives a hold back untouched, for a turn that generated nothing. */
export async function releaseReservation(input: {
  periodId: string;
  credits: number;
}) {
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "UsagePeriod"
       SET "reservedCredits" = GREATEST(0, "reservedCredits" - ${input.credits}),
           "updatedAt" = now()
     WHERE "id" = ${input.periodId}
  `);
}

/**
 * Converts a hold into a charge.
 *
 * GREATEST clamps the release, so settling twice is a no-op rather than a
 * negative balance. spentCredits is deliberately not clamped to the
 * allowance: a turn that overshot its hold was still generated and still
 * cost the provider. The percentage is what clamps, not the ledger.
 */
export async function settleReservation(input: {
  periodId: string;
  reservedCredits: number;
  actualCredits: number;
  geminiCalls: number;
}) {
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "UsagePeriod"
       SET "reservedCredits" = GREATEST(0, "reservedCredits" - ${input.reservedCredits}),
           "spentCredits"    = "spentCredits" + ${input.actualCredits},
           "geminiRequests"  = "geminiRequests" + ${input.geminiCalls},
           "turnCount"       = "turnCount" + 1,
           "updatedAt"       = now()
     WHERE "id" = ${input.periodId}
  `);
}

/** Enough settled turns that their mean is worth quoting back to the user. */
const minSamplesForForecast = 5;
const forecastSampleSize = 20;

export async function readUsageSnapshot(input: {
  userId: string;
  timeZone: string | null | undefined;
}): Promise<UsageSnapshot> {
  const period = await openPeriod(input);

  const [breakdown, recentChatTurns] = await Promise.all([
    prisma.usageEntry.groupBy({
      by: ["feature"],
      where: { periodId: period.id, status: UsageEntryStatus.SETTLED },
      _sum: { actualCredits: true },
    }),
    // Forecast from chat alone: it is the turn a student repeats, and mixing
    // in a collection quiz worth ten of them would make the number
    // meaningless.
    prisma.usageEntry.findMany({
      where: {
        userId: input.userId,
        status: UsageEntryStatus.SETTLED,
        feature: UsageFeature.CHAT,
        actualCredits: { gt: 0 },
      },
      orderBy: { createdAt: "desc" },
      take: forecastSampleSize,
      select: { actualCredits: true },
    }),
  ]);

  const percent = usagePercent(period);
  const remainingCredits = Math.max(
    0,
    period.allowanceCredits - period.spentCredits,
  );

  let estimatedRequestsRemaining: number | null = null;

  if (recentChatTurns.length >= minSamplesForForecast) {
    const mean =
      recentChatTurns.reduce((total, turn) => total + turn.actualCredits, 0) /
      recentChatTurns.length;

    if (mean > 0) {
      estimatedRequestsRemaining = Math.floor(remainingCredits / mean);
    }
  }

  return {
    percent,
    band: resolveUsageBand(percent),
    usedCredits: period.spentCredits,
    allowanceCredits: period.allowanceCredits,
    remainingCredits,
    geminiRequests: period.geminiRequests,
    geminiRequestAllowance: period.geminiRequestAllowance,
    estimatedRequestsRemaining,
    resetsAt: period.periodEnd.toISOString(),
    breakdown: breakdown
      .map((row) => ({
        feature: row.feature,
        credits: row._sum.actualCredits ?? 0,
      }))
      .filter((row) => row.credits > 0)
      .sort((a, b) => b.credits - a.credits),
  };
}

/**
 * The same read, memoized for the length of one request.
 *
 * The app shell reads the allowance on every render, and so does anything
 * rendered inside it that shows the meter — /settings and its overlay both
 * do. Without this they each run the read again, and `openPeriod` is a
 * write, so a single page was issuing the day's upsert more than once.
 *
 * Arguments are positional primitives on purpose: `cache` compares them with
 * `Object.is`, so the object literal `readUsageSnapshot` takes would be a
 * fresh miss on every call.
 */
export const getUsageSnapshotForUser = cache(
  (userId: string, timeZone: string | null | undefined) =>
    readUsageSnapshot({ userId, timeZone }),
);
