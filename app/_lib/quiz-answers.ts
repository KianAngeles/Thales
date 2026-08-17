// Reading a stored quiz attempt, shared by the server actions that grade and
// aggregate and by the client surfaces that render a scored attempt.
//
// Deliberately free of Prisma imports: `quiz-taking-surface.tsx` is a client
// component, and pulling this out of `quizzes.ts` would drag the Postgres
// driver into the browser bundle — the same trap `quiz-set-source.ts` exists
// to avoid.

/** `QuizAttempt.answers` as stored: question id → the choice index picked. */
export type AttemptAnswerMap = Record<string, number>;

export function getAttemptAnswerMap(value: unknown): AttemptAnswerMap {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    return {};
  }

  return Object.entries(value).reduce<AttemptAnswerMap>((acc, [key, raw]) => {
    if (Number.isInteger(raw)) {
      acc[key] = Number(raw);
    }

    return acc;
  }, {});
}

/**
 * Whether this attempt actually holds an answer for the question.
 *
 * Worth its own function because a missing key reads as `undefined`, and
 * `undefined !== correctChoice` is true — so "not answered" and "answered
 * wrongly" look identical to a naive comparison. That is harmless when
 * rendering one attempt (submitting rejects partial answers, so the map is
 * complete), but scoring absence as a miss would quietly bias any aggregate
 * built across many attempts.
 */
export function wasAsked(map: AttemptAnswerMap, questionId: string) {
  return Object.hasOwn(map, questionId);
}

export function wasMissed(
  map: AttemptAnswerMap,
  question: { id: string; correctChoice: number },
) {
  return wasAsked(map, question.id) && map[question.id] !== question.correctChoice;
}
