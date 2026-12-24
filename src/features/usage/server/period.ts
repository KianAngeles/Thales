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
import {
  buildWeeklyUsage,
  lastSevenDayKeys,
  type WeeklyUsage,
} from "@/src/features/usage/domain/weekly-usage";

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

/** Whether today's Gemini requests are gone. Reads only: a day not yet opened has them all. */
export async function isGeminiUsedUp(userId: string): Promise<boolean> {
  const period = await findLivePeriod(userId, new Date());

  return period !== null && period.geminiRequests >= period.geminiRequestAllowance;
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

  // PostgreSQL skips a concurrent insert for the same key in one statement.
  // The winner keeps its allowance, counters, and reset time.
  await prisma.usagePeriod.createMany({
    data: {
      userId: input.userId,
      dayKey,
      periodEnd: getPeriodEnd(now, timeZone),
      allowanceCredits: DEFAULT_ALLOWANCE_CREDITS,
      geminiRequestAllowance: DEFAULT_GEMINI_REQUEST_ALLOWANCE,
    },
    skipDuplicates: true,
  });

  // A separate read can see the winning insert. Prefer the live period in
  // case a concurrent timezone change inserted a different key.
  return (
    (await findLivePeriod(input.userId, now)) ??
    prisma.usagePeriod.findUniqueOrThrow({
      where: { userId_dayKey: { userId: input.userId, dayKey } },
      select: periodSelect,
    })
  );
}

/**
 * Hands back holds whose turn never finished — a crash between reserving and
 * Selection, RESERVED-to-EXPIRED, and every grouped period release are one
 * bounded statement. SKIP LOCKED lets concurrent sweepers claim disjoint rows.
 */
export const expiredReservationBatchSize = 500;

export async function sweepExpiredReservations(userId: string) {
  const rows = await prisma.$queryRaw<Array<{ count: number }>>(Prisma.sql`
    WITH "candidates" AS (
      SELECT "id"
        FROM "UsageEntry"
       WHERE "userId" = ${userId}
         AND "status" = 'RESERVED'
         AND "expiresAt" < now()
       ORDER BY "expiresAt" ASC, "id" ASC
       LIMIT ${expiredReservationBatchSize}
       FOR UPDATE SKIP LOCKED
    ),
    "expired" AS (
      UPDATE "UsageEntry" AS "entry"
         SET "status" = 'EXPIRED',
             "settledAt" = now()
        FROM "candidates"
       WHERE "entry"."id" = "candidates"."id"
         AND "entry"."status" = 'RESERVED'
      RETURNING "entry"."periodId", "entry"."estimatedCredits"
    ),
    "released" AS (
      SELECT "periodId", SUM("estimatedCredits")::integer AS "credits"
        FROM "expired"
       GROUP BY "periodId"
    ),
    "updatedPeriods" AS (
      UPDATE "UsagePeriod" AS "period"
         SET "reservedCredits" = GREATEST(
               0,
               "period"."reservedCredits" - "released"."credits"
             ),
             "updatedAt" = now()
        FROM "released"
       WHERE "period"."id" = "released"."periodId"
      RETURNING "period"."id"
    )
    SELECT COUNT(*)::integer AS "count" FROM "expired"
  `);

  return rows[0]?.count ?? 0;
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
/**
 * Takes the hold, or returns null.
 *
 * **Credits are the only refusal condition, and `resolveLimitReason` in
 * `server/meter.ts` depends on that.** It tells the student why by reading a
 * fresh snapshot, so another condition added here needs a branch there or it
 * will be reported as a concurrent hold. The day's Gemini requests are not one:
 * they close one provider, not the app (`server/gemini-limit.ts`).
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
  entryId: string;
  periodId: string;
}) {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    WITH "released" AS (
      UPDATE "UsageEntry"
         SET "status" = 'RELEASED',
             "settledAt" = now()
       WHERE "id" = ${input.entryId}
         AND "periodId" = ${input.periodId}
         AND "status" = 'RESERVED'
      RETURNING "periodId", "estimatedCredits"
    )
    UPDATE "UsagePeriod" AS "period"
       SET "reservedCredits" = GREATEST(
             0,
             "period"."reservedCredits" - "released"."estimatedCredits"
           ),
           "updatedAt" = now()
      FROM "released"
     WHERE "period"."id" = "released"."periodId"
    RETURNING "period"."id"
  `);

  return rows.length > 0;
}

/**
 * Converts a hold into a charge.
 *
 * Entry and period move together in one statement. The RESERVED predicate is
 * the idempotency key: a retry, expiry race, or simultaneous settle can win
 * once only. The entry keeps all provider usage, except that a waived turn
 * settles at 0 credits and a capped study set at its charge. The period
 * receives the charge, which may be lower when a turn has a quoted maximum.
 */
export async function settleReservation(input: {
  entryId: string;
  periodId: string;
  actualCredits: number;
  chargedCredits: number;
  inputTokens: number;
  outputTokens: number;
  tokensMeasured: boolean;
  geminiCalls: number;
  provider: string | null;
  model: string | null;
}) {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    WITH "settled" AS (
      UPDATE "UsageEntry"
         SET "status" = 'SETTLED',
             "actualCredits" = ${input.actualCredits},
             "inputTokens" = ${input.inputTokens},
             "outputTokens" = ${input.outputTokens},
             "tokensMeasured" = ${input.tokensMeasured},
             "geminiCalls" = ${input.geminiCalls},
             "provider" = ${input.provider}::"AiProvider",
             "model" = ${input.model},
             "settledAt" = now()
       WHERE "id" = ${input.entryId}
         AND "periodId" = ${input.periodId}
         AND "status" = 'RESERVED'
      RETURNING "periodId", "estimatedCredits"
    )
    UPDATE "UsagePeriod" AS "period"
       SET "reservedCredits" = GREATEST(
             0,
             "period"."reservedCredits" - "settled"."estimatedCredits"
           ),
           "spentCredits" = "period"."spentCredits" + ${input.chargedCredits},
           "geminiRequests" = "period"."geminiRequests" + ${input.geminiCalls},
           "turnCount" = "period"."turnCount" + 1,
           "updatedAt" = now()
      FROM "settled"
     WHERE "period"."id" = "settled"."periodId"
    RETURNING "period"."id"
  `);

  return rows.length > 0;
}

/** Enough settled turns that their mean is worth quoting back to the user. */
const minSamplesForForecast = 5;
const forecastSampleSize = 20;

type UsageBreakdownRow = {
  feature: UsageFeature | null;
  actualCredits: number;
  spentCredits: number;
  geminiRequests: number;
};

/**
 * What a student is shown for one period: the settled credits per feature,
 * less the credits the app absorbed (settled total minus what the period
 * actually charged, never below zero). Rows left at zero or below are dropped.
 * Shared by today's card and the weekly read so the two can never disagree.
 *
 * All of it is taken off RESEARCH_WRITING, which is right for a capped section
 * Draft. Study sets and the other research runs, a section's Structure and
 * Coach included, store their charge, so they add nothing here. Paper
 * details and "ask again" are capped too but store their full usage, so an
 * overrun of theirs is also taken off RESEARCH_WRITING.
 */
export function adjustForAbsorbedCredits(
  rows: ReadonlyArray<{ feature: UsageFeature | null; actualCredits: number }>,
  spentCredits: number,
): Array<{ feature: UsageFeature; credits: number }> {
  const settledCredits = rows.reduce((total, row) => total + row.actualCredits, 0);
  const absorbedCredits = Math.max(0, settledCredits - spentCredits);

  return rows
    .flatMap(({ feature, actualCredits }) => feature
      ? [{
          feature,
          credits: actualCredits - (feature === UsageFeature.RESEARCH_WRITING ? absorbedCredits : 0),
        }]
      : [],
    )
    .filter((row) => row.credits > 0);
}

export async function readUsageSnapshot(input: {
  userId: string;
  timeZone: string | null | undefined;
}): Promise<UsageSnapshot> {
  const period = await openPeriod(input);

  const [breakdown, recentChatTurns] = await Promise.all([
    // Read the period counters and entry totals in one snapshot so a
    // concurrent settlement cannot look like an absorbed overrun.
    prisma.$queryRaw<UsageBreakdownRow[]>(Prisma.sql`
      SELECT "entry"."feature"::text AS "feature",
             COALESCE(SUM("entry"."actualCredits"), 0)::integer AS "actualCredits",
             "period"."spentCredits", "period"."geminiRequests"
        FROM "UsagePeriod" AS "period"
        LEFT JOIN "UsageEntry" AS "entry"
          ON "entry"."periodId" = "period"."id" AND "entry"."status" = 'SETTLED'
       WHERE "period"."id" = ${period.id}
       GROUP BY "entry"."feature", "period"."spentCredits", "period"."geminiRequests"
    `),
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

  const spentCredits = breakdown[0]?.spentCredits ?? period.spentCredits;
  const geminiRequests = breakdown[0]?.geminiRequests ?? period.geminiRequests;
  const percent = usagePercent({ allowanceCredits: period.allowanceCredits, spentCredits });
  const remainingCredits = Math.max(0, period.allowanceCredits - spentCredits);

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
    usedCredits: spentCredits,
    allowanceCredits: period.allowanceCredits,
    remainingCredits,
    geminiRequests,
    geminiRequestAllowance: period.geminiRequestAllowance,
    estimatedRequestsRemaining,
    resetsAt: period.periodEnd.toISOString(),
    // The student breakdown follows the period's charged total, while an entry
    // can hold more than was charged.
    breakdown: adjustForAbsorbedCredits(breakdown, spentCredits).sort(
      (a, b) => b.credits - a.credits,
    ),
  };
}

/**
 * The same read, memoized for the length of one request.
 *
 * The app shell reads the allowance on every render, and so does anything
 * rendered inside it that shows the meter — /settings does. Without this they each run the read again, and `openPeriod` is a
 * write, so a single page could try to open the day's period more than once.
 *
 * Arguments are positional primitives on purpose: `cache` compares them with
 * `Object.is`, so the object literal `readUsageSnapshot` takes would be a
 * fresh miss on every call.
 */
export const getUsageSnapshotForUser = cache(
  (userId: string, timeZone: string | null | undefined) =>
    readUsageSnapshot({ userId, timeZone }),
);

type WeeklyUsageRow = {
  dayKey: string;
  feature: UsageFeature | null;
  actualCredits: number;
  spentCredits: number;
};

/**
 * The last seven local days of settled usage, from one query.
 *
 * Each day is the period's own `dayKey`, so an entry belongs to the local day
 * its period was opened for, not to the UTC day of its timestamp. Every day
 * gets the same absorbed-credit adjustment as today's card, using that
 * period's `spentCredits` from the same statement.
 */
export async function readWeeklyUsage(
  userId: string,
  timeZone: string,
  now: Date = new Date(),
): Promise<WeeklyUsage> {
  const todayKey = getZonedDayKey(now, resolveTimeZone(timeZone));
  const dayKeys = lastSevenDayKeys(todayKey);

  const rows = await prisma.$queryRaw<WeeklyUsageRow[]>(Prisma.sql`
    SELECT "period"."dayKey" AS "dayKey",
           "entry"."feature"::text AS "feature",
           COALESCE(SUM("entry"."actualCredits"), 0)::integer AS "actualCredits",
           "period"."spentCredits"
      FROM "UsagePeriod" AS "period"
      LEFT JOIN "UsageEntry" AS "entry"
        ON "entry"."periodId" = "period"."id" AND "entry"."status" = 'SETTLED'
     WHERE "period"."userId" = ${userId}
       AND "period"."dayKey" IN (${Prisma.join(dayKeys)})
     GROUP BY "period"."dayKey", "entry"."feature", "period"."spentCredits"
  `);

  const byDay = new Map<string, WeeklyUsageRow[]>();
  for (const row of rows) {
    byDay.set(row.dayKey, [...(byDay.get(row.dayKey) ?? []), row]);
  }

  const sums = [...byDay].flatMap(([dayKey, dayRows]) =>
    // One period per day (userId_dayKey unique), and the GROUP BY carries its spentCredits, so the first row is enough.
    adjustForAbsorbedCredits(dayRows, dayRows[0]?.spentCredits ?? 0).map((row) => ({
      dayKey,
      ...row,
    })),
  );

  return buildWeeklyUsage(todayKey, sums);
}
