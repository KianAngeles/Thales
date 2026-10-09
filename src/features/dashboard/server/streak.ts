import "server-only";

import { cache } from "react";
import { ProgressEventType } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import type { StreakCountsAs } from "@/src/features/settings/domain/defaults";
import { readPreferences } from "@/src/features/settings/server/read";
import {
  buildStudyStreak,
  STREAK_QUERY_DAYS,
} from "@/src/features/dashboard/domain/streak";
import { getZonedDayKey, resolveTimeZone } from "@/src/lib/time/zone";

/**
 * Which events light a square, per the user's `streakCountsAs`.
 *
 * Here rather than in defaults.ts because this is the only place that has to
 * know the `ProgressEventType` members, and defaults.ts is deliberately
 * Prisma-free so the settings controls can import it on the client.
 *
 * "Review" is the two events that are a study session. The rest record
 * material being produced — a summary saved, a deck generated, a quiz written,
 * a source read — which is work, but not the work the schedule is asking for.
 * Every value is listed rather than deriving one side by exclusion, so an
 * event type added later has to be classified on purpose instead of silently
 * counting. Nothing in the type enforces that, so
 * test/research-progress-event.test.ts asserts every ProgressEventType member
 * appears under "any".
 */
export const STREAK_EVENT_TYPES: Record<StreakCountsAs, ProgressEventType[]> = {
  any: [
    ProgressEventType.SUMMARY_SAVED,
    ProgressEventType.FLASHCARDS_SAVED,
    ProgressEventType.QUIZ_SAVED,
    ProgressEventType.QUIZ_COMPLETED,
    ProgressEventType.FLASHCARDS_REVIEWED,
    // Decision D6: research activity is study, and it is not review.
    // Adding it to "review" would rewrite streaks students already earned.
    ProgressEventType.RESEARCH_SOURCE_READ,
    // Same D6 narrowing. Generating a synthesis is study; it is not review.
    ProgressEventType.RESEARCH_SYNTHESIS_SAVED,
    // Same again for drafting a section (R5).
    ProgressEventType.RESEARCH_SECTION_DRAFTED,
  ],
  review: [
    ProgressEventType.QUIZ_COMPLETED,
    ProgressEventType.FLASHCARDS_REVIEWED,
  ],
};

/**
 * One row per day the user did something, in their own calendar.
 *
 * The column is `createdAt` holding UTC, so it is first stamped as UTC and
 * only then shifted into their zone — reading it as local time directly would
 * slide every event by the offset. Bounds stay in SQL rather than as a Date
 * parameter so no driver-side timestamp conversion applies.
 *
 * The allowed types are a parameter rather than two query bodies: with "any"
 * the list is simply every member, so the filter is a no-op and there is one
 * piece of SQL to keep correct instead of two. `type` is an enum, so it needs
 * the ::text cast before it will meet a text array.
 *
 * Exported so the dashboard snapshot can run it inside its own Promise.all
 * rather than paying a second round trip for the same rows.
 */
export function queryStreakDayCounts(
  userId: string,
  timeZone: string,
  countsAs: StreakCountsAs,
) {
  return prisma.$queryRaw<Array<{ day: string; count: number }>>`
      SELECT
        to_char(
          (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}::text)::date,
          'YYYY-MM-DD'
        ) AS day,
        COUNT(*)::int AS count
      FROM "ProgressEvent"
      WHERE "userId" = ${userId}
        AND "type"::text = ANY(${STREAK_EVENT_TYPES[countsAs]}::text[])
        AND "createdAt" >= (now() AT TIME ZONE 'UTC') - make_interval(days => ${STREAK_QUERY_DAYS})
      GROUP BY 1
    `;
}

/**
 * The streak on its own, for surfaces that want the number without the dozen
 * other counts the dashboard snapshot gathers. Flashcard reviews already feed
 * it, so on /flashcards it is a real figure rather than decoration.
 */
export const getStudyStreakForCurrentUser = cache(async () => {
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return null;
  }

  const timeZone = resolveTimeZone(appUser.timeZone);
  const preferences = await readPreferences(appUser.id);
  const dayCounts = await queryStreakDayCounts(
    appUser.id,
    timeZone,
    preferences.streakCountsAs,
  );

  return buildStudyStreak({
    today: getZonedDayKey(new Date(), timeZone),
    counts: new Map(
      dayCounts.map((row) => [row.day, Number(row.count)] as const),
    ),
    weekStartsOn: preferences.weekStartsOn,
  });
});
