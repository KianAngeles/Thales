// What the quiz library needs to know about a saved set: where it stands, how
// to say so, and how to order and filter a shelf of them.
//
// Pure and client-safe, like the rest of domain/ — it takes a snapshot the
// server already fetched plus whatever the browser knows about unfinished
// runs, and returns display facts. No new queries, and nothing here reaches
// Prisma.

import type { SavedQuizProgress } from "@/src/features/quizzes/domain/progress";

export type QuizStatus = "in-progress" | "completed" | "not-started";

export const QUIZ_STATUS_LABELS: Record<QuizStatus, string> = {
  "in-progress": "In progress",
  completed: "Completed",
  "not-started": "Not started",
};

/**
 * Score bands. 80 is a pass most people would call solid; under 60 is the
 * warning. The band between is "neutral" rather than a softer warning:
 * Graphite keeps amber for things that need attention, and 70% does not.
 */
const STRONG_SCORE = 80;
const WEAK_SCORE = 60;

export type ScoreTone = "success" | "neutral" | "error";

export function getScoreTone(percentage: number): ScoreTone {
  if (percentage >= STRONG_SCORE) {
    return "success";
  }

  return percentage >= WEAK_SCORE ? "neutral" : "error";
}

export function getScorePercentage(
  correctAnswers: number,
  totalQuestions: number,
) {
  if (totalQuestions === 0) {
    return 0;
  }

  return Math.round((correctAnswers / totalQuestions) * 100);
}

type LibraryQuizSet = {
  id: string;
  title: string;
  updatedAt: Date | string;
  questions: unknown[];
  sourceDocumentIds: string[];
  attempts: Array<{ correctAnswers: number; totalQuestions: number }>;
  _count: { attempts: number };
};

/**
 * An unfinished run outranks a finished one: someone who walked away mid-quiz
 * wants to be told they can pick it up, not reminded what they scored last
 * week.
 */
export function getQuizStatus(
  quizSet: Pick<LibraryQuizSet, "attempts">,
  progress: SavedQuizProgress | undefined,
): QuizStatus {
  if (progress) {
    return "in-progress";
  }

  return quizSet.attempts.length > 0 ? "completed" : "not-started";
}

export type QuizProgressSummary = {
  label: string;
  value: string;
  /** 0–100, for the bar under the label. */
  percent: number;
  tone: ScoreTone | "primary" | "muted";
};

export function summarizeQuizProgress(
  quizSet: LibraryQuizSet,
  status: QuizStatus,
  progress: SavedQuizProgress | undefined,
): QuizProgressSummary {
  if (status === "in-progress" && progress) {
    const answered = Object.keys(progress.answers).length;
    const total = progress.deck.length;

    return {
      label: `Question ${progress.currentIndex + 1} of ${total}`,
      value: `${answered} answered`,
      percent: total === 0 ? 0 : Math.round((answered / total) * 100),
      tone: "primary",
    };
  }

  const latest = quizSet.attempts[0];

  if (status === "completed" && latest) {
    const percentage = getScorePercentage(
      latest.correctAnswers,
      latest.totalQuestions,
    );

    return {
      label: "Latest score",
      value: `${percentage}% · ${latest.correctAnswers}/${latest.totalQuestions}`,
      percent: percentage,
      tone: getScoreTone(percentage),
    };
  }

  return {
    label: `${quizSet.questions.length} questions`,
    value: "No attempts yet",
    percent: 0,
    tone: "muted",
  };
}

export function getQuizCallToAction(status: QuizStatus) {
  switch (status) {
    case "in-progress":
      return "Continue attempt";
    case "completed":
      return "Review results";
    default:
      return "Start quiz";
  }
}

// --- Toolbar --------------------------------------------------------------

export const QUIZ_SORT_OPTIONS = [
  { value: "recent", label: "Recently updated" },
  { value: "score-desc", label: "Highest score" },
  { value: "score-asc", label: "Lowest score" },
  { value: "questions-desc", label: "Most questions" },
] as const;

export type QuizSortOption = (typeof QUIZ_SORT_OPTIONS)[number]["value"];

function latestScore(quizSet: LibraryQuizSet) {
  const latest = quizSet.attempts[0];

  return latest
    ? getScorePercentage(latest.correctAnswers, latest.totalQuestions)
    : null;
}

export function sortQuizSets<T extends LibraryQuizSet>(
  quizSets: T[],
  sort: QuizSortOption,
): T[] {
  const sorted = [...quizSets];

  switch (sort) {
    case "score-desc":
    case "score-asc": {
      const direction = sort === "score-desc" ? -1 : 1;

      // Never-attempted sets have no score to rank, so they sink to the
      // bottom of either ordering rather than pretending to be a zero.
      return sorted.sort((a, b) => {
        const scoreA = latestScore(a);
        const scoreB = latestScore(b);

        if (scoreA === null && scoreB === null) {
          return 0;
        }

        if (scoreA === null) {
          return 1;
        }

        if (scoreB === null) {
          return -1;
        }

        return (scoreA - scoreB) * direction;
      });
    }
    case "questions-desc":
      return sorted.sort((a, b) => b.questions.length - a.questions.length);
    default:
      return sorted.sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      );
  }
}

export function summarizeQuizLibrary(quizSets: LibraryQuizSet[]) {
  const scored = quizSets
    .map(latestScore)
    .filter((score): score is number => score !== null);

  return {
    setCount: quizSets.length,
    questionCount: quizSets.reduce(
      (total, quizSet) => total + quizSet.questions.length,
      0,
    ),
    // "—" rather than 0%: nobody has scored anything, which is not the same
    // as everybody scoring nothing.
    averageScore:
      scored.length === 0
        ? null
        : Math.round(
            scored.reduce((total, score) => total + score, 0) / scored.length,
          ),
    attemptCount: quizSets.reduce(
      (total, quizSet) => total + quizSet._count.attempts,
      0,
    ),
  };
}
