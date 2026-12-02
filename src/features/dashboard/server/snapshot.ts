import "server-only";

import { cache } from "react";
import { DocumentOrigin, ResearchSourceState } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import { PREFERENCE_DEFAULTS } from "@/src/features/settings/domain/defaults";
import { readPreferences } from "@/src/features/settings/server/read";
import { buildStudyStreak } from "@/src/features/dashboard/domain/streak";
import { queryStreakDayCounts } from "@/src/features/dashboard/server/streak";
import {
  buildContinueItems,
  formatHomeDate,
  type ContinueSources,
} from "@/src/features/dashboard/domain/continue";
import {
  buildQuizScoreTrend,
  buildWeeklyActivity,
  TREND_ATTEMPTS,
} from "@/src/features/dashboard/domain/trends";
import {
  buildUpNextTasks,
  describeReviewQueue,
} from "@/src/features/dashboard/domain/up-next";
import {
  getDueFlashcardCountForCurrentUser,
  listDueFlashcardsForCurrentUser,
} from "@/src/features/flashcards/server/flashcards";
import { getWeakSpotCountForCurrentUser } from "@/src/features/quizzes/server/weak-spots";
import { getQuizSetSource } from "@/src/features/quizzes/domain/source";
import { listStudyPartnerSessionsForCurrentUser } from "@/src/features/study-partner/server/sessions";
import {
  DEFAULT_TIME_ZONE,
  getZonedDayKey,
  resolveTimeZone,
} from "@/src/lib/time/zone";

/** How many of each kind are read before Continue picks the newest four. */
const CONTINUE_CANDIDATES = 4;

/** How many unsummarised documents are named in the Up next row. */
const UNSUMMARIZED_NAMED = 2;

const quizSourceSelect = {
  id: true,
  title: true,
  updatedAt: true,
  document: { select: { id: true, title: true } },
  collection: { select: { id: true, name: true } },
  _count: { select: { questions: true } },
} as const;

type HomeViewer = NonNullable<Awaited<ReturnType<typeof getOptionalOnboardedAppUser>>>;

async function loadHomeSnapshot(appUser: HomeViewer) {
  const timeZone = resolveTimeZone(appUser.timeZone);
  const preferences = await readPreferences(appUser.id);
  const now = new Date();
  const today = getZonedDayKey(now, timeZone);

  const [
    due,
    dueQueue,
    deckCount,
    nextDue,
    weakSpotCount,
    unsummarizedCount,
    unsummarizedNewest,
    sourcesMissingYear,
    projects,
    chats,
    documents,
    quizSets,
    recentAttempts,
    streakDayCounts,
  ] = await Promise.all([
    // The capped queue, shared (and cache()d) with the sidebar count, so
    // Home, the sidebar and Study can never name different numbers.
    getDueFlashcardCountForCurrentUser(),
    // The queue itself, for how many decks it draws from. Also cache()d, and
    // what /flashcards/review builds, so the deck count is the real one.
    listDueFlashcardsForCurrentUser(),
    prisma.flashcardSet.count({ where: { userId: appUser.id } }),
    prisma.flashcard.findFirst({
      where: { flashcardSet: { userId: appUser.id }, dueAt: { gt: now } },
      orderBy: { dueAt: "asc" },
      select: { dueAt: true },
    }),
    getWeakSpotCountForCurrentUser(),
    // The same set the Library's "Waiting on a summary" tile counts.
    // `ingestionStatus` is not a filter here: an uploaded PDF stays PENDING
    // until its first generation, so PENDING is exactly the waiting case.
    prisma.document.count({
      where: {
        userId: appUser.id,
        origin: DocumentOrigin.LIBRARY,
        summary: { is: null },
      },
    }),
    prisma.document.findMany({
      where: {
        userId: appUser.id,
        origin: DocumentOrigin.LIBRARY,
        summary: { is: null },
      },
      orderBy: { updatedAt: "desc" },
      take: UNSUMMARIZED_NAMED,
      select: { id: true, title: true },
    }),
    // Excluded sources are never cited, and an archived project is shelved,
    // so neither has a missing year worth fixing.
    prisma.researchSource.groupBy({
      by: ["projectId"],
      where: {
        userId: appUser.id,
        year: null,
        state: { not: ResearchSourceState.EXCLUDED },
        project: { archivedAt: null },
      },
      _count: { _all: true },
    }),
    prisma.researchProject.findMany({
      where: { userId: appUser.id, archivedAt: null },
      orderBy: { updatedAt: "desc" },
      take: CONTINUE_CANDIDATES,
      select: {
        id: true,
        title: true,
        phase: true,
        updatedAt: true,
        _count: { select: { sources: true } },
      },
    }),
    // Already read (and cache()d) by the app shell for the sidebar.
    listStudyPartnerSessionsForCurrentUser(),
    prisma.document.findMany({
      where: { userId: appUser.id, origin: DocumentOrigin.LIBRARY },
      orderBy: { updatedAt: "desc" },
      take: CONTINUE_CANDIDATES,
      select: {
        id: true,
        title: true,
        updatedAt: true,
        summary: { select: { id: true } },
        flashcardSet: { select: { id: true } },
        quizSet: { select: { id: true } },
      },
    }),
    prisma.quizSet.findMany({
      where: { userId: appUser.id },
      orderBy: { updatedAt: "desc" },
      take: CONTINUE_CANDIDATES,
      select: quizSourceSelect,
    }),
    // Newest first so `take` keeps the latest; the trend reverses them.
    prisma.quizAttempt.findMany({
      where: { quizSet: { userId: appUser.id }, totalQuestions: { gt: 0 } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: TREND_ATTEMPTS,
      select: {
        id: true,
        correctAnswers: true,
        totalQuestions: true,
        createdAt: true,
        quizSet: { select: quizSourceSelect },
      },
    }),
    queryStreakDayCounts(appUser.id, timeZone, preferences.streakCountsAs),
  ]);

  const dayCounts = new Map(
    streakDayCounts.map((row) => [row.day, Number(row.count)] as const),
  );

  // A quiz written long ago but taken yesterday belongs in Continue, so the
  // quizzes behind recent attempts join the recently written ones.
  const quizzes = new Map<string, ContinueSources["quizzes"][number]>();

  for (const quizSet of quizSets) {
    quizzes.set(quizSet.id, {
      id: quizSet.id,
      title: quizSet.title,
      updatedAt: quizSet.updatedAt,
      source: getQuizSetSource(quizSet),
      questionCount: quizSet._count.questions,
      latestAttempt: null,
    });
  }

  for (const attempt of recentAttempts) {
    const existing = quizzes.get(attempt.quizSet.id);

    if (existing?.latestAttempt) {
      continue; // Attempts arrive newest first; the first one is the latest.
    }

    quizzes.set(attempt.quizSet.id, {
      id: attempt.quizSet.id,
      title: attempt.quizSet.title,
      updatedAt: attempt.quizSet.updatedAt,
      source: getQuizSetSource(attempt.quizSet),
      questionCount: attempt.quizSet._count.questions,
      latestAttempt: {
        correctAnswers: attempt.correctAnswers,
        totalQuestions: attempt.totalQuestions,
        createdAt: attempt.createdAt,
      },
    });
  }

  // A recently written quiz may last have been taken before the ten attempts
  // above, so its own latest attempt is looked up rather than calling it
  // "not taken yet". One query, and only when there is such a quiz.
  const untaken = [...quizzes.values()].filter((quiz) => !quiz.latestAttempt);

  if (untaken.length > 0) {
    const latest = await prisma.quizAttempt.findMany({
      where: {
        quizSetId: { in: untaken.map((quiz) => quiz.id) },
        quizSet: { userId: appUser.id },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      distinct: ["quizSetId"],
      select: { quizSetId: true, correctAnswers: true, totalQuestions: true, createdAt: true },
    });

    for (const attempt of latest) {
      const quiz = quizzes.get(attempt.quizSetId);

      if (quiz) {
        quiz.latestAttempt = attempt;
      }
    }
  }

  const projectTitles = new Map(projects.map((project) => [project.id, project.title]));
  const missingProjectIds = sourcesMissingYear
    .map((group) => group.projectId)
    .filter((id) => !projectTitles.has(id));

  if (missingProjectIds.length > 0) {
    const extra = await prisma.researchProject.findMany({
      where: { id: { in: missingProjectIds }, userId: appUser.id },
      select: { id: true, title: true },
    });

    for (const project of extra) {
      projectTitles.set(project.id, project.title);
    }
  }

  return {
    signedIn: true,
    dateLabel: formatHomeDate(now, timeZone),
    today,
    weekStartsOn: preferences.weekStartsOn,
    weeklyGoalDays: preferences.weeklyGoalDays,
    continueItems: buildContinueItems({
      projects: projects.map((project) => ({
        id: project.id,
        title: project.title,
        phase: project.phase,
        updatedAt: project.updatedAt,
        sourceCount: project._count.sources,
      })),
      chats,
      documents: documents.map((document) => ({
        id: document.id,
        title: document.title,
        updatedAt: document.updatedAt,
        hasSummary: Boolean(document.summary),
        hasFlashcards: Boolean(document.flashcardSet),
        hasQuiz: Boolean(document.quizSet),
      })),
      quizzes: [...quizzes.values()],
    }),
    timeZone,
    review: describeReviewQueue({
      signedIn: true,
      due,
      queueDeckCount: new Set(dueQueue.map((card) => card.flashcardSetId)).size,
      deckCount,
      nextDueLabel: nextDue ? formatHomeDate(nextDue.dueAt, timeZone) : null,
    }),
    tasks: buildUpNextTasks({
      weakSpotCount,
      unsummarized: { count: unsummarizedCount, newest: unsummarizedNewest },
      sourcesMissingYear: sourcesMissingYear.map((group) => ({
        projectId: group.projectId,
        projectTitle: projectTitles.get(group.projectId) ?? "A research project",
        count: group._count._all,
      })),
    }),
    weeklyActivity: buildWeeklyActivity({
      today,
      counts: dayCounts,
      weekStartsOn: preferences.weekStartsOn,
    }),
    quizScores: buildQuizScoreTrend(
      recentAttempts.map((attempt) => ({
        id: attempt.id,
        correctAnswers: attempt.correctAnswers,
        totalQuestions: attempt.totalQuestions,
        createdAt: attempt.createdAt,
        quizLabel: getQuizSetSource(attempt.quizSet)?.label ?? attempt.quizSet.title,
      })),
    ),
    streak: buildStudyStreak({
      today,
      counts: dayCounts,
      weekStartsOn: preferences.weekStartsOn,
    }),
  };
}

/**
 * Derived from the loader rather than hand-written, so the signed-out snapshot
 * below cannot drift out of shape when the real one gains a field.
 */
export type HomeSnapshot = Awaited<ReturnType<typeof loadHomeSnapshot>>;

/**
 * What Home shows a signed-out visitor: the real layout, nothing in it, and a
 * headline that explains the product.
 */
function signedOutHomeSnapshot(): HomeSnapshot {
  const now = new Date();
  const today = getZonedDayKey(now, DEFAULT_TIME_ZONE);

  return {
    signedIn: false,
    dateLabel: formatHomeDate(now, DEFAULT_TIME_ZONE),
    today,
    weekStartsOn: PREFERENCE_DEFAULTS.weekStartsOn,
    weeklyGoalDays: PREFERENCE_DEFAULTS.weeklyGoalDays,
    continueItems: [],
    timeZone: DEFAULT_TIME_ZONE,
    review: describeReviewQueue({
      signedIn: false,
      due: 0,
      queueDeckCount: 0,
      deckCount: 0,
      nextDueLabel: null,
    }),
    tasks: [],
    weeklyActivity: { points: [], total: 0 },
    quizScores: { points: [], latest: null, average: null },
    streak: buildStudyStreak({ today, counts: new Map(), weekStartsOn: PREFERENCE_DEFAULTS.weekStartsOn }),
  };
}

export const getHomeSnapshotForCurrentUser = cache(async (): Promise<HomeSnapshot> => {
  // Above the loader on purpose: the weak-spot and queue readers inside it
  // would otherwise run for an anonymous visitor.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return signedOutHomeSnapshot();
  }

  return loadHomeSnapshot(appUser);
});
