import type { QuizMode } from "@/src/features/settings/domain/defaults";

/**
 * How a quiz is laid out while it is being taken.
 *
 * "one" shows one question at a time and checks each answer; "all" puts every
 * question on one page, submitted together. The stored setting keeps its old
 * values (standard, flashcard) so nobody's preference changes; only what they
 * are called on screen did.
 */
export type QuizLayout = "one" | "all";

export const QUIZ_LAYOUT_LABELS: Record<QuizLayout, string> = {
  one: "One at a time",
  all: "All questions",
};

export function layoutFromMode(mode: QuizMode): QuizLayout {
  return mode === "flashcard" ? "one" : "all";
}

export function modeFromLayout(layout: QuizLayout): QuizMode {
  return layout === "one" ? "flashcard" : "standard";
}

/** How many of these questions have an answer. */
export function countAnswered(questionIds: readonly string[], answers: Readonly<Record<string, number>>) {
  return questionIds.filter((id) => answers[id] !== undefined).length;
}

/**
 * The All questions page can be submitted once every question on it has an
 * answer, and not before: the server scores complete attempts only, and an
 * attempt with gaps would not be comparable to the others.
 */
export function canSubmitAll(questionIds: readonly string[], answers: Readonly<Record<string, number>>) {
  return questionIds.length > 0 && countAnswered(questionIds, answers) === questionIds.length;
}

/**
 * This attempt's score and the one before it, for "64% → 79%". Attempts come
 * newest first; the previous one is whichever was taken just before.
 */
export function scoreChange(
  attempts: ReadonlyArray<{ id: string; correctAnswers: number; totalQuestions: number }>,
  attemptId: string,
): { current: number; previous: number | null } | null {
  const index = attempts.findIndex((attempt) => attempt.id === attemptId);

  if (index === -1) {
    return null;
  }

  const percent = (attempt: { correctAnswers: number; totalQuestions: number }) =>
    attempt.totalQuestions > 0 ? Math.round((attempt.correctAnswers / attempt.totalQuestions) * 100) : 0;
  const previous = attempts.slice(index + 1).find((attempt) => attempt.totalQuestions > 0);

  return { current: percent(attempts[index]), previous: previous ? percent(previous) : null };
}
