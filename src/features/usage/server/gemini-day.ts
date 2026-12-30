import "server-only";

import { Prisma } from "@prisma/client";
import { after } from "next/server";
import {
  geminiDayKey,
  geminiDayOpensAt,
  refusalFor,
  type GeminiDayReading,
  type GeminiRefusal,
} from "@/src/features/usage/domain/gemini-day";
import { env } from "@/src/lib/config/env";
import { prisma } from "@/src/lib/db/client";

// The one count of Google's free requests, shared by everyone in Thales.
//
// Each request is counted here before it is sent, and never given back: Google
// counts a request that failed or timed out too. The reading can be a moment
// old, so only the claim decides.

/** `day` is the day it was counted on, which is the one to close if Google says it is used up. */
export type GeminiClaim = { ok: true; day: string } | ({ ok: false } & GeminiRefusal);

/**
 * Counts one request to Google's AI, or refuses it and counts nothing.
 *
 * `onlyGemini` is for a PDF no other AI can read: it may use the day's last
 * requests, which are kept for those. Rejects when the count can't be written,
 * and then nothing may be sent.
 */
export async function claimGeminiRequest({ userId, onlyGemini, now = new Date() }: {
  userId: string;
  onlyGemini: boolean;
  /** For a test or a script. */
  now?: Date;
}): Promise<GeminiClaim> {
  const day = geminiDayKey(now);
  const dayLimit = env.geminiDailyRequests - (onlyGemini ? 0 : env.geminiScannedReserve);

  // A statement of its own: the claim below can only lock rows that were there
  // when it started.
  await prisma.$executeRaw(Prisma.sql`
    WITH "newDay" AS (
      INSERT INTO "GeminiDay" ("day") VALUES (${day}) ON CONFLICT DO NOTHING
    )
    INSERT INTO "GeminiDayStudent" ("day", "userId") VALUES (${day}, ${userId}) ON CONFLICT DO NOTHING
  `);

  // One statement, because the pooler keeps no transaction or lock between two.
  //
  // Requests that arrive together queue on the day's row. The one that waited
  // is given the row as the last one left it, not as it was when it started
  // (READ COMMITTED, FOR UPDATE), so the checks are on the real counts. The
  // joins fix the order, day first, so two claims never wait for each other;
  // and both rows stay locked until both are raised.
  const [verdict] = await prisma.$queryRaw<Array<{ verdict: "ok" | GeminiRefusal["reason"] }>>(Prisma.sql`
    WITH "theDay" AS MATERIALIZED (
      SELECT "day", "requests", "closedAt"
        FROM "GeminiDay"
       WHERE "day" = ${day}
         FOR UPDATE
    ), "theStudent" AS MATERIALIZED (
      SELECT "student"."day", "student"."userId", "student"."requests" AS "used",
             "theDay"."requests" AS "total", "theDay"."closedAt"
        FROM "theDay"
        JOIN "GeminiDayStudent" AS "student" ON "student"."day" = "theDay"."day"
       WHERE "student"."userId" = ${userId}
         FOR UPDATE OF "student"
    ), "judged" AS MATERIALIZED (
      SELECT "day", "userId",
             CASE
               WHEN "used" >= ${env.geminiStudentRequests} THEN 'student'
               WHEN "closedAt" IS NOT NULL OR "total" >= ${dayLimit} THEN 'day'
               ELSE 'ok'
             END AS "verdict"
        FROM "theStudent"
    ), "raisedDay" AS (
      UPDATE "GeminiDay" AS "target"
         SET "requests" = "target"."requests" + 1
        FROM "judged"
       WHERE "judged"."verdict" = 'ok' AND "target"."day" = "judged"."day"
    ), "raisedStudent" AS (
      UPDATE "GeminiDayStudent" AS "target"
         SET "requests" = "target"."requests" + 1
        FROM "judged"
       WHERE "judged"."verdict" = 'ok'
         AND "target"."day" = "judged"."day" AND "target"."userId" = "judged"."userId"
    )
    SELECT "verdict" FROM "judged"
  `);

  if (!verdict) {
    throw new Error("The count of Google AI requests has no row for this student.");
  }

  maybeSweepOldDays();

  return verdict.verdict === "ok"
    ? { ok: true, day }
    : { ok: false, reason: verdict.verdict, opensAt: geminiDayOpensAt(now) };
}

/** Google itself said this day is used up, so nobody asks again until the next one. */
export async function closeGeminiDay(day: string): Promise<void> {
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "GeminiDay" ("day", "closedAt") VALUES (${day}, now())
    ON CONFLICT ("day") DO UPDATE SET "closedAt" = COALESCE("GeminiDay"."closedAt", now())
  `);
}

export async function readGeminiDay(userId: string): Promise<GeminiDayReading> {
  const now = new Date();
  const day = geminiDayKey(now);
  const [everyone, student] = await Promise.all([
    prisma.geminiDay.findUnique({ where: { day }, select: { requests: true, closedAt: true } }),
    prisma.geminiDayStudent.findUnique({ where: { day_userId: { day, userId } }, select: { requests: true } }),
  ]);
  const share = env.geminiStudentRequests;
  const leftOf = (limit: number) => everyone?.closedAt ? 0 : Math.max(0, limit - (everyone?.requests ?? 0));

  return {
    // A share lowered during the day would otherwise read "5 of your 3".
    used: Math.min(share, student?.requests ?? 0),
    share,
    left: leftOf(env.geminiDailyRequests - env.geminiScannedReserve),
    leftForScans: leftOf(env.geminiDailyRequests),
    opensAt: geminiDayOpensAt(now),
  };
}

/**
 * The same for a page, and for a turn about to start: null when Google's AI
 * isn't set up, or when its count can't be read, which must break neither.
 */
export async function readGoogleAi(userId: string): Promise<GeminiDayReading | null> {
  if (!env.geminiApiKey?.trim()) {
    return null;
  }

  try {
    return await readGeminiDay(userId);
  } catch (error) {
    console.error("[usage] could not read the count of Google AI requests:", error);
    return null;
  }
}

/** Whether an ordinary request to Google's AI would be refused now. */
export async function isGeminiUsedUp(userId: string): Promise<boolean> {
  return refusalFor(await readGeminiDay(userId), false) !== null;
}

const KEPT_DAYS = 30;
const SWEEP_INTERVAL_MS = 6 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
let nextSweepAt = 0;

/** There is no scheduler in this app, so old days are cleared after a turn, now and then. */
function maybeSweepOldDays() {
  const now = Date.now();

  if (now < nextSweepAt) {
    return;
  }

  try {
    after(sweepOldDays);
    nextSweepAt = now + SWEEP_INTERVAL_MS;
  } catch {
    // `after` throws where there is no request, as in a script. The next turn sweeps.
  }
}

async function sweepOldDays() {
  const old = { day: { lt: geminiDayKey(new Date(Date.now() - KEPT_DAYS * DAY_MS)) } };

  try {
    await prisma.geminiDayStudent.deleteMany({ where: old });
    await prisma.geminiDay.deleteMany({ where: old });
  } catch (error) {
    console.warn("[usage] could not clear old days of Google AI requests:", error);
  }
}
