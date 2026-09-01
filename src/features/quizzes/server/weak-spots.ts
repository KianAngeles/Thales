import "server-only";

import type { Prisma } from "@prisma/client";
import { cache } from "react";
import { prisma } from "@/src/lib/db/client";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import { getAttemptAnswerMap, wasAsked, wasMissed } from "@/src/features/quizzes/domain/answers";
import { getQuizSetSource, type QuizSetSource } from "@/src/features/quizzes/domain/source";

// "Weak spots" are the questions a user got wrong the last time they sat each
// quiz, weighted by how often they have missed them before.
//
// Membership is the *most recent* attempt rather than "missed at least twice
// ever", for two reasons: it clears itself when the user actually fixes
// something, and it still says something useful to someone who has taken each
// quiz once. The repeat count rides along as a marker rather than as the
// entry condition.
//
// It is aggregated in JS rather than SQL because an attempt's answers live in
// a JSON blob keyed by question id, which Postgres cannot group by usefully.

/** Matches the attempt history depth the quizzes surface already shows. */
const ATTEMPT_HISTORY_LIMIT = 20;

/** Beyond this a "practice these" run stops being a practice run. */
export const MAX_DRILL_QUESTIONS = 20;

export type WeakSpotState =
  /** Missed more than once — the real repeat offender. */
  | "repeat"
  /** Right before, wrong now. */
  | "slipped"
  /** Only ever asked once, and missed it. */
  | "new";

export type WeakSpotQuestion = {
  id: string;
  prompt: string;
  choices: string[];
  correctChoice: number;
  explanation: string;
  timesMissed: number;
  timesAsked: number;
  state: WeakSpotState;
};

export type WeakSpotGroup = {
  quizSetId: string;
  source: QuizSetSource | null;
  /** The quiz's answer key was not written by Gemini — see below. */
  degradedGrounding: boolean;
  questions: WeakSpotQuestion[];
  /** Missed on an earlier attempt, correct on the latest one. */
  clearedCount: number;
};

function resolveState(timesMissed: number, timesAsked: number): WeakSpotState {
  if (timesMissed > 1) {
    return "repeat";
  }

  return timesAsked > 1 ? "slipped" : "new";
}

/**
 * A window in PostgreSQL is the important bound here. A nested Prisma `take`
 * on a to-many relation can still scan every child row before trimming it;
 * row_number limits each quiz set before attempt JSON reaches the application.
 */
type RecentAttempt = {
  id: string;
  quizSetId: string;
  answers: Prisma.JsonValue;
};

async function listRecentAttempts(userId: string) {
  return prisma.$queryRaw<RecentAttempt[]>`
    SELECT ranked."id", ranked."quizSetId", ranked."answers"
    FROM (
      SELECT
        attempt."id",
        attempt."quizSetId",
        attempt."answers",
        ROW_NUMBER() OVER (
          PARTITION BY attempt."quizSetId"
          ORDER BY attempt."createdAt" DESC, attempt."id" DESC
        ) AS history_rank
      FROM "QuizAttempt" AS attempt
      INNER JOIN "QuizSet" AS quiz_set ON quiz_set."id" = attempt."quizSetId"
      WHERE quiz_set."userId" = ${userId}
    ) AS ranked
    WHERE ranked.history_rank <= ${ATTEMPT_HISTORY_LIMIT}
    ORDER BY ranked."quizSetId", ranked.history_rank
  `;
}

async function aggregate(userId: string) {
  const [quizSets, attempts] = await Promise.all([
    prisma.quizSet.findMany({
      where: { userId },
      select: {
        id: true,
        degradedGrounding: true,
        document: { select: { id: true, title: true } },
        collection: { select: { id: true, name: true } },
        questions: {
          orderBy: { position: "asc" },
          select: {
            id: true,
            prompt: true,
            choices: true,
            correctChoice: true,
            explanation: true,
          },
        },
      },
    }),
    listRecentAttempts(userId),
  ]);

  const attemptsBySet = new Map<string, typeof attempts>();

  for (const attempt of attempts) {
    const bucket = attemptsBySet.get(attempt.quizSetId);

    if (bucket) {
      bucket.push(attempt);
    } else {
      attemptsBySet.set(attempt.quizSetId, [attempt]);
    }
  }

  const groups: WeakSpotGroup[] = [];

  for (const quizSet of quizSets) {
    const setAttempts = attemptsBySet.get(quizSet.id) ?? [];

    // A quiz nobody has sat yet has no weak spots. Skipping explicitly
    // matters: an empty answer map would otherwise report every question as
    // missed, since a missing key compares unequal to the correct choice.
    if (setAttempts.length === 0) {
      continue;
    }

    const maps = setAttempts.map((attempt) => getAttemptAnswerMap(attempt.answers));
    const latest = maps[0];
    const questions: WeakSpotQuestion[] = [];
    let clearedCount = 0;

    for (const question of quizSet.questions) {
      let timesAsked = 0;
      let timesMissed = 0;

      for (const map of maps) {
        if (!wasAsked(map, question.id)) {
          continue;
        }

        timesAsked += 1;

        if (wasMissed(map, question)) {
          timesMissed += 1;
        }
      }

      const missedLatest = wasMissed(latest, question);

      if (!missedLatest) {
        // Right now, wrong before — evidence the page is worth using.
        if (timesMissed > 0 && wasAsked(latest, question.id)) {
          clearedCount += 1;
        }

        continue;
      }

      questions.push({
        id: question.id,
        prompt: question.prompt,
        choices: question.choices,
        correctChoice: question.correctChoice,
        explanation: question.explanation,
        timesMissed,
        timesAsked,
        state: resolveState(timesMissed, timesAsked),
      });
    }

    if (questions.length === 0 && clearedCount === 0) {
      continue;
    }

    // Fully deterministic, so the list does not reshuffle between loads.
    questions.sort(
      (a, b) =>
        b.timesMissed - a.timesMissed ||
        b.timesMissed / b.timesAsked - a.timesMissed / a.timesAsked ||
        a.prompt.localeCompare(b.prompt),
    );

    groups.push({
      quizSetId: quizSet.id,
      source: getQuizSetSource(quizSet),
      degradedGrounding: quizSet.degradedGrounding,
      questions,
      clearedCount,
    });
  }

  groups.sort(
    (a, b) =>
      b.questions.length - a.questions.length ||
      (a.source?.label ?? "").localeCompare(b.source?.label ?? ""),
  );

  return groups;
}

export const listWeakSpotsForCurrentUser = cache(async () => {
  // Signed-out visitors browse this surface read-only, so it returns
  // empty rather than redirecting.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return [];
  }

  return aggregate(appUser.id);
});

export const getWeakSpotCountForCurrentUser = cache(async () => {
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return 0;
  }

  const [quizSets, attempts] = await Promise.all([
    prisma.quizSet.findMany({
      where: { userId: appUser.id },
      select: {
        id: true,
        questions: {
          select: { id: true, correctChoice: true },
        },
      },
    }),
    listRecentAttempts(appUser.id),
  ]);
  const attemptsBySet = new Map<string, RecentAttempt[]>();

  for (const attempt of attempts) {
    const bucket = attemptsBySet.get(attempt.quizSetId);

    if (bucket) {
      bucket.push(attempt);
    } else {
      attemptsBySet.set(attempt.quizSetId, [attempt]);
    }
  }

  let count = 0;

  for (const quizSet of quizSets) {
    const latest = attemptsBySet.get(quizSet.id)?.[0];

    if (!latest) {
      continue;
    }

    const answers = getAttemptAnswerMap(latest.answers);

    for (const question of quizSet.questions) {
      if (wasMissed(answers, question)) {
        count += 1;
      }
    }
  }

  return count;
});
