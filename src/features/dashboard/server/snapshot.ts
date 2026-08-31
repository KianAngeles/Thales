import "server-only";

import { cache } from "react";
import { DocumentOrigin, ProgressEventType } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { readProgressEventMetadata } from "@/src/server/progress";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import {
  PREFERENCE_DEFAULTS,
  type StreakCountsAs,
} from "@/src/features/settings/domain/defaults";
import { readPreferences } from "@/src/features/settings/server/read";
import { buildStudyStreak, STREAK_QUERY_DAYS } from "@/src/features/dashboard/domain/streak";
import { getWeakSpotCountForCurrentUser } from "@/src/features/quizzes/server/weak-spots";
import {
  DEFAULT_TIME_ZONE,
  getZonedDayKey,
  resolveTimeZone,
} from "@/src/lib/time/zone";

/**
 * Which events light a square, per the user's `streakCountsAs`.
 *
 * The split is here rather than in defaults.ts because this is the only module
 * that has to know the `ProgressEventType` members, and defaults.ts is
 * deliberately Prisma-free so the settings controls can import it on the
 * client.
 *
 * "Review" is the two events that are a study session. The other three record
 * material being produced — a summary saved, a deck generated, a quiz written —
 * which is work, but not the work the schedule is asking for. Every value is
 * listed rather than deriving one side by exclusion, so a sixth event type
 * added later has to be classified on purpose instead of silently counting.
 */
const STREAK_EVENT_TYPES: Record<StreakCountsAs, ProgressEventType[]> = {
  any: [
    ProgressEventType.SUMMARY_SAVED,
    ProgressEventType.FLASHCARDS_SAVED,
    ProgressEventType.QUIZ_SAVED,
    ProgressEventType.QUIZ_COMPLETED,
    ProgressEventType.FLASHCARDS_REVIEWED,
  ],
  review: [
    ProgressEventType.QUIZ_COMPLETED,
    ProgressEventType.FLASHCARDS_REVIEWED,
  ],
};

const dashboardRecentDocumentSelect = {
  id: true,
  title: true,
  content: true,
  sourceType: true,
  originalFileName: true,
  updatedAt: true,
  summary: {
    select: {
      id: true,
      updatedAt: true,
    },
  },
  flashcardSet: {
    select: {
      id: true,
      updatedAt: true,
    },
  },
  quizSet: {
    select: {
      id: true,
      updatedAt: true,
    },
  },
} as const;

const recentSummarySelect = {
  id: true,
  updatedAt: true,
  generationCount: true,
  document: {
    select: {
      id: true,
      title: true,
      sourceType: true,
      originalFileName: true,
    },
  },
} as const;

const recentFlashcardSetSelect = {
  id: true,
  title: true,
  updatedAt: true,
  generationCount: true,
  document: {
    select: {
      id: true,
      title: true,
    },
  },
  cards: {
    select: {
      id: true,
    },
  },
} as const;

const recentQuizSetSelect = {
  id: true,
  title: true,
  updatedAt: true,
  generationCount: true,
  document: {
    select: {
      id: true,
      title: true,
    },
  },
  collection: {
    select: {
      id: true,
      name: true,
    },
  },
  questions: {
    select: {
      id: true,
    },
  },
  attempts: {
    orderBy: {
      createdAt: "desc",
    },
    take: 1,
    select: {
      id: true,
      correctAnswers: true,
      totalQuestions: true,
      createdAt: true,
    },
  },
} as const;

const recentProgressEventSelect = {
  id: true,
  type: true,
  metadata: true,
  createdAt: true,
  document: {
    select: {
      id: true,
      title: true,
    },
  },
} as const;

function getProgressEventPresentation(event: {
  type: ProgressEventType;
  metadata: unknown;
  document: {
    id: string;
    title: string;
  } | null;
}) {
  const metadata = readProgressEventMetadata(event.metadata);

  switch (event.type) {
    case ProgressEventType.SUMMARY_SAVED:
      return {
        label: metadata.regenerated ? "Summary regenerated" : "Summary generated",
        description: event.document
          ? `Saved summary on ${event.document.title}.`
          : "Saved a document summary.",
        tone: "primary" as const,
        href: event.document ? `/documents/${event.document.id}` : "/documents",
      };
    case ProgressEventType.FLASHCARDS_SAVED:
      return {
        label: metadata.regenerated
          ? "Flashcards regenerated"
          : "Flashcards generated",
        description: event.document
          ? `Saved recall cards for ${event.document.title}.`
          : "Saved a flashcard deck.",
        tone: "success" as const,
        href: event.document ? `/documents/${event.document.id}` : "/flashcards",
      };
    case ProgressEventType.QUIZ_SAVED:
      return {
        label: metadata.regenerated ? "Quiz regenerated" : "Quiz generated",
        description: event.document
          ? `Saved a quiz set for ${event.document.title}.`
          : metadata.collectionName
            ? `Saved a quiz set across the ${metadata.collectionName} collection.`
            : "Saved a quiz set.",
        tone: "primary" as const,
        href: event.document ? `/documents/${event.document.id}` : "/quizzes",
      };
    case ProgressEventType.FLASHCARDS_REVIEWED: {
      const cardsReviewed = metadata.cardsReviewed ?? 0;

      return {
        label: "Flashcards reviewed",
        description: `Reviewed ${cardsReviewed} ${
          cardsReviewed === 1 ? "card" : "cards"
        } from the spaced-repetition queue.`,
        tone: "success" as const,
        href: "/flashcards/review",
      };
    }
    case ProgressEventType.QUIZ_COMPLETED: {
      const correctAnswers = metadata.correctAnswers ?? 0;
      const totalQuestions = metadata.totalQuestions ?? 0;

      return {
        label: "Quiz completed",
        description: event.document
          ? `Finished ${event.document.title} with ${correctAnswers}/${totalQuestions} correct.`
          : metadata.collectionName
            ? `Finished the ${metadata.collectionName} collection quiz with ${correctAnswers}/${totalQuestions} correct.`
            : `Finished a quiz with ${correctAnswers}/${totalQuestions} correct.`,
        tone: "success" as const,
        href: event.document ? `/documents/${event.document.id}` : "/quizzes",
      };
    }
    default:
      return {
        label: "Study activity saved",
        description: "A tracked study action was recorded.",
        tone: "neutral" as const,
        href: "/dashboard",
      };
  }
}

type DashboardViewer = NonNullable<
  Awaited<ReturnType<typeof getOptionalOnboardedAppUser>>
>;

async function loadDashboardSnapshot(appUser: DashboardViewer) {
  const timeZone = resolveTimeZone(appUser.timeZone);
  const preferences = await readPreferences(appUser.id);

  const [
    documentCount,
    summaryCount,
    flashcardSetCount,
    quizSetCount,
    dueFlashcardCount,
    progressEventCount,
    completedDocumentCount,
    weakSpotCount,
    recentDocuments,
    recentSummaries,
    recentFlashcardSets,
    recentQuizSets,
    recentProgressEvents,
    streakDayCounts,
  ] = await Promise.all([
    prisma.document.count({
      where: {
        userId: appUser.id,
        // The library hides chat attachments, so counting them here made the
        // dashboard claim more documents than /documents would ever show.
        origin: DocumentOrigin.LIBRARY,
      },
    }),
    prisma.summary.count({
      where: {
        userId: appUser.id,
      },
    }),
    prisma.flashcardSet.count({
      where: {
        userId: appUser.id,
      },
    }),
    prisma.quizSet.count({
      where: {
        userId: appUser.id,
      },
    }),
    prisma.flashcard.count({
      where: {
        dueAt: {
          lte: new Date(),
        },
        flashcardSet: {
          userId: appUser.id,
        },
      },
    }),
    prisma.progressEvent.count({
      where: {
        userId: appUser.id,
      },
    }),
    prisma.document.count({
      where: {
        userId: appUser.id,
        origin: DocumentOrigin.LIBRARY,
        summary: {
          isNot: null,
        },
        flashcardSet: {
          isNot: null,
        },
        quizSet: {
          isNot: null,
        },
      },
    }),
    // Inside the Promise.all rather than awaited before it. requireOnboardedAppUser
    // is cache()d, so the nested session lookup costs nothing extra.
    getWeakSpotCountForCurrentUser(),
    prisma.document.findMany({
      where: {
        userId: appUser.id,
        origin: DocumentOrigin.LIBRARY,
      },
      orderBy: {
        updatedAt: "desc",
      },
      take: 3,
      select: dashboardRecentDocumentSelect,
    }),
    prisma.summary.findMany({
      where: {
        userId: appUser.id,
      },
      orderBy: {
        updatedAt: "desc",
      },
      take: 3,
      select: recentSummarySelect,
    }),
    prisma.flashcardSet.findMany({
      where: {
        userId: appUser.id,
      },
      orderBy: {
        updatedAt: "desc",
      },
      take: 3,
      select: recentFlashcardSetSelect,
    }),
    prisma.quizSet.findMany({
      where: {
        userId: appUser.id,
      },
      orderBy: {
        updatedAt: "desc",
      },
      take: 3,
      select: recentQuizSetSelect,
    }),
    prisma.progressEvent.findMany({
      where: {
        userId: appUser.id,
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 6,
      select: recentProgressEventSelect,
    }),
    // One row per day the user did something, in their own calendar. The
    // column is `timestamp` holding UTC, so it is first stamped as UTC and
    // only then shifted into their zone — reading it as local time directly
    // would slide every event by the offset. Bounds stay in SQL rather than
    // as a Date parameter so no driver-side timestamp conversion applies.
    //
    // The allowed types are a parameter rather than two query bodies: with
    // "any" the list is simply every member, so the filter is a no-op and
    // there is one piece of SQL to keep correct instead of two. `type` is an
    // enum, so it needs the ::text cast before it will meet a text array.
    prisma.$queryRaw<Array<{ day: string; count: number }>>`
      SELECT
        to_char(
          (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}::text)::date,
          'YYYY-MM-DD'
        ) AS day,
        COUNT(*)::int AS count
      FROM "ProgressEvent"
      WHERE "userId" = ${appUser.id}
        AND "type"::text = ANY(${STREAK_EVENT_TYPES[preferences.streakCountsAs]}::text[])
        AND "createdAt" >= (now() AT TIME ZONE 'UTC') - make_interval(days => ${STREAK_QUERY_DAYS})
      GROUP BY 1
    `,
  ]);

  const streak = buildStudyStreak({
    today: getZonedDayKey(new Date(), timeZone),
    counts: new Map(
      streakDayCounts.map((row) => [row.day, Number(row.count)] as const),
    ),
    weekStartsOn: preferences.weekStartsOn,
  });

  return {
    timeZone,
    weekStartsOn: preferences.weekStartsOn,
    weeklyGoalDays: preferences.weeklyGoalDays,
    streak,
    counts: {
      documentCount,
      summaryCount,
      flashcardSetCount,
      quizSetCount,
      dueFlashcardCount,
      progressEventCount,
      completedDocumentCount,
      weakSpotCount,
    },
    recentDocuments,
    recentSummaries,
    recentFlashcardSets,
    recentQuizSets,
    recentProgressEvents: recentProgressEvents.map((event) => ({
      id: event.id,
      createdAt: event.createdAt,
      ...getProgressEventPresentation(event),
    })),
  };
}

/**
 * Derived from the loader rather than hand-written, so the empty snapshot
 * below cannot drift out of shape when the real one gains a field.
 */
export type DashboardSnapshot = Awaited<ReturnType<typeof loadDashboardSnapshot>>;

/**
 * What the dashboard shows a signed-out visitor: the real shell, all zeros.
 *
 * The streak is built rather than hand-written for the same reason the type
 * is derived. UTC is fine here — with no activity the grid is never drawn
 * (the card only renders when `totalActions > 0`), so the only thing the zone
 * would decide is which column counts as today.
 */
function emptyDashboardSnapshot(): DashboardSnapshot {
  return {
    timeZone: DEFAULT_TIME_ZONE,
    weekStartsOn: PREFERENCE_DEFAULTS.weekStartsOn,
    weeklyGoalDays: PREFERENCE_DEFAULTS.weeklyGoalDays,
    streak: buildStudyStreak({
      today: getZonedDayKey(new Date(), DEFAULT_TIME_ZONE),
      counts: new Map(),
    }),
    counts: {
      documentCount: 0,
      summaryCount: 0,
      flashcardSetCount: 0,
      quizSetCount: 0,
      dueFlashcardCount: 0,
      progressEventCount: 0,
      completedDocumentCount: 0,
      weakSpotCount: 0,
    },
    recentDocuments: [],
    recentSummaries: [],
    recentFlashcardSets: [],
    recentQuizSets: [],
    recentProgressEvents: [],
  };
}

export const getDashboardSnapshotForCurrentUser = cache(
  async (): Promise<DashboardSnapshot> => {
    // Above the loader's Promise.all on purpose: getWeakSpotCountForCurrentUser
    // is nested inside it and would otherwise run for an anonymous visitor.
    const appUser = await getOptionalOnboardedAppUser();

    if (!appUser) {
      return emptyDashboardSnapshot();
    }

    return loadDashboardSnapshot(appUser);
  },
);
