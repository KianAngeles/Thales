import "server-only";

import { cache } from "react";
import { ProgressEventType } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import { readProgressEventMetadata } from "@/src/server/progress";
import { shiftDays } from "@/src/features/dashboard/domain/streak";
import {
  buildDailyReviews,
  buildDueForecast,
  DUE_CHART_DAYS,
  REVIEW_CHART_DAYS,
} from "@/src/features/flashcards/domain/study-charts";
import { getDueFlashcardCountForCurrentUser } from "@/src/features/flashcards/server/flashcards";
import { getZonedDayKey, resolveTimeZone } from "@/src/lib/time/zone";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Due cards per day in the student's calendar, from the oldest overdue card
 * to the end of the forecast. Grouped in SQL, like the streak, so a large
 * backlog is counted rather than sent over the wire card by card. `dueAt`
 * holds UTC, so it is stamped as UTC before being shifted into their zone.
 */
function queryDueByDay(userId: string, timeZone: string) {
  return prisma.$queryRaw<Array<{ day: string; count: number }>>`
    SELECT
      to_char(((f."dueAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}::text)::date, 'YYYY-MM-DD') AS day,
      COUNT(*)::int AS count
    FROM "Flashcard" f
    JOIN "FlashcardSet" s ON s.id = f."flashcardSetId"
    WHERE s."userId" = ${userId}
      AND f."dueAt" < (now() AT TIME ZONE 'UTC') + make_interval(days => ${DUE_CHART_DAYS + 1})
    GROUP BY 1
  `;
}

/**
 * How many decks hold a card due by the end of today in the student's zone:
 * the same cards as today's bar, so "45 due across 4 decks" counts both
 * numbers over one set rather than the deck count of the capped queue.
 */
function queryDueDeckCount(userId: string, timeZone: string, today: string) {
  return prisma.$queryRaw<Array<{ count: number }>>`
    SELECT COUNT(DISTINCT f."flashcardSetId")::int AS count
    FROM "Flashcard" f
    JOIN "FlashcardSet" s ON s.id = f."flashcardSetId"
    WHERE s."userId" = ${userId}
      AND ((f."dueAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}::text)::date <= ${today}::date
  `;
}

/**
 * The top of Study: today's queue, and the two charts. Signed out, every
 * number is zero and both charts are empty.
 */
export const getStudyOverviewForCurrentUser = cache(async () => {
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return {
      queueCount: 0,
      dueDeckCount: 0,
      deckCount: 0,
      quizCount: 0,
      totalDue: 0,
      reviews: { points: [], total: 0 },
      forecast: { points: [], total: 0 },
    };
  }

  const timeZone = resolveTimeZone(appUser.timeZone);
  const now = new Date();
  const today = getZonedDayKey(now, timeZone);
  // A day of slack either side of the window, so no zone offset can clip it.
  const windowStart = new Date(now.getTime() - (REVIEW_CHART_DAYS + 1) * DAY_MS);

  const [queueCount, dueDecks, reviewEvents, earlier, dueRows, deckCount, quizCount] = await Promise.all([
    getDueFlashcardCountForCurrentUser(),
    queryDueDeckCount(appUser.id, timeZone, today),
    prisma.progressEvent.findMany({
      where: { userId: appUser.id, type: ProgressEventType.FLASHCARDS_REVIEWED, createdAt: { gte: windowStart } },
      select: { createdAt: true, metadata: true },
    }),
    prisma.progressEvent.findFirst({
      where: { userId: appUser.id, type: ProgressEventType.FLASHCARDS_REVIEWED, createdAt: { lt: windowStart } },
      select: { id: true },
    }),
    queryDueByDay(appUser.id, timeZone),
    prisma.flashcardSet.count({ where: { userId: appUser.id } }),
    prisma.quizSet.count({ where: { userId: appUser.id } }),
  ]);

  // One event per local day, keyed by the day it was written in their zone.
  const counts = new Map<string, number>();
  const firstChartDay = shiftDays(today, -(REVIEW_CHART_DAYS - 1));
  let reviewedBeforeWindow = Boolean(earlier);

  for (const event of reviewEvents) {
    const day = getZonedDayKey(event.createdAt, timeZone);
    const reviewed = readProgressEventMetadata(event.metadata).cardsReviewed ?? 0;

    if (day < firstChartDay) {
      reviewedBeforeWindow ||= reviewed > 0;
      continue;
    }

    counts.set(day, (counts.get(day) ?? 0) + reviewed);
  }

  const dueByDay = new Map(dueRows.map((row) => [row.day, Number(row.count)] as const));
  const forecast = buildDueForecast({ today, dueByDay });

  return {
    queueCount,
    dueDeckCount: Number(dueDecks[0]?.count ?? 0),
    deckCount,
    quizCount,
    totalDue: forecast.points[0]?.value ?? 0,
    reviews: buildDailyReviews({ today, counts, hasEarlierReviews: reviewedBeforeWindow }),
    forecast,
  };
});
