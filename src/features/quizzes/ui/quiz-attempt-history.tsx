"use client";

import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { StatStrip } from "@/src/ui/stat-strip";
import { formatDateTime, formatDuration } from "@/src/ui/format/dates";
import { getScorePercentage, getScoreTone } from "@/src/features/quizzes/domain/library";
import { normalizeStoredAnswers } from "@/src/features/quizzes/domain/answers";
import {
  QuizScoreChart,
  getDeltaLabel,
  summarizeAttemptScores,
} from "@/src/features/quizzes/ui/quiz-score-trend";

type Attempt = {
  id: string;
  correctAnswers: number;
  totalQuestions: number;
  createdAt: Date | string;
  answers: unknown;
};

const scoreToneClassName = {
  success: "text-success",
  warning: "text-warning",
  error: "text-error",
} as const;

/**
 * Total time on an attempt, or null when it predates per-question timing.
 * Older rows show a dash rather than a confident "0s".
 */
function getElapsedLabel(attempt: Attempt) {
  const timed = Object.values(normalizeStoredAnswers(attempt.answers)).filter(
    (answer) => answer.elapsedMs !== null,
  );

  if (timed.length === 0) {
    return null;
  }

  return formatDuration(
    timed.reduce((sum, answer) => sum + (answer.elapsedMs ?? 0), 0),
  );
}

type QuizAttemptHistoryProps = {
  quizSet: { title: string; attempts: Attempt[] };
  onOpenAttempt: (attemptId: string) => void;
  onStartFresh: () => void;
};

export function QuizAttemptHistory({
  quizSet,
  onOpenAttempt,
  onStartFresh,
}: QuizAttemptHistoryProps) {
  const scores = summarizeAttemptScores(quizSet.attempts);

  if (!scores) {
    return null;
  }

  const bestScore = scores.best;
  // Only the first attempt reaching the best score is tagged, so a tie does
  // not label two rows "Best".
  const bestAttemptId = [...quizSet.attempts]
    .reverse()
    .find(
      (attempt) =>
        getScorePercentage(attempt.correctAnswers, attempt.totalQuestions) ===
        bestScore,
    )?.id;

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Attempt history
          </p>
          <h1 className="text-wrap-balance text-3xl leading-tight">
            {quizSet.title}
          </h1>
          <p className="text-base leading-8 text-muted">
            Saved results stay attached to this quiz set until the quiz is
            regenerated.
          </p>
        </div>
        <Button type="button" onClick={onStartFresh}>
          Start a fresh attempt
        </Button>
      </div>

      <div className="overflow-hidden rounded-[28px] border border-border bg-surface shadow-[var(--shadow-soft)]">
        <StatStrip
          className="rounded-none border-x-0 border-t-0"
          stats={[
            { label: "Best", value: `${scores.best}%` },
            { label: "Average", value: `${scores.average}%` },
            { label: "Attempts", value: scores.attemptCount },
            {
              label: "Trend",
              value:
                scores.delta === null
                  ? "—"
                  : `${scores.delta > 0 ? "+" : ""}${scores.delta}%`,
              valueTone:
                scores.delta === null || scores.delta === 0
                  ? "foreground"
                  : scores.delta > 0
                    ? "success"
                    : "error",
            },
          ]}
        />
        <div className="px-6 py-6">
          <QuizScoreChart attempts={quizSet.attempts} variant="full" />
          {scores.delta !== null ? (
            <p className="sr-only">{getDeltaLabel(scores.delta)}</p>
          ) : null}
        </div>
      </div>

      <div className="overflow-hidden rounded-[28px] border border-border bg-surface">
        <table className="w-full text-left">
          <caption className="sr-only">
            Every saved attempt at {quizSet.title}
          </caption>
          <thead>
            <tr className="border-b border-border bg-background/50 text-xs uppercase tracking-[0.14em] text-muted">
              <th scope="col" className="px-6 py-3.5 font-semibold">
                Submitted
              </th>
              <th scope="col" className="px-6 py-3.5 font-semibold">
                Score
              </th>
              <th scope="col" className="px-6 py-3.5 font-semibold">
                Correct
              </th>
              <th scope="col" className="px-6 py-3.5 font-semibold">
                Time
              </th>
              <th scope="col" className="px-6 py-3.5" />
            </tr>
          </thead>
          <tbody>
            {quizSet.attempts.map((attempt, index) => {
              const percentage = getScorePercentage(
                attempt.correctAnswers,
                attempt.totalQuestions,
              );
              const elapsed = getElapsedLabel(attempt);

              return (
                <tr
                  key={attempt.id}
                  className="border-b border-border last:border-b-0 hover:bg-primary/5"
                >
                  <th scope="row" className="px-6 py-4 text-sm font-normal text-foreground">
                    <button
                      type="button"
                      onClick={() => onOpenAttempt(attempt.id)}
                      className="rounded text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {formatDateTime(attempt.createdAt)}
                    </button>
                  </th>
                  <td
                    className={[
                      "px-6 py-4 font-serif text-lg",
                      scoreToneClassName[getScoreTone(percentage)],
                    ].join(" ")}
                  >
                    {percentage}%
                  </td>
                  <td className="px-6 py-4 text-sm text-muted">
                    {attempt.correctAnswers} / {attempt.totalQuestions}
                  </td>
                  <td className="px-6 py-4 text-sm text-muted">
                    {/* Attempts submitted before per-question timing existed
                        have nothing to report here. */}
                    {elapsed ?? "—"}
                  </td>
                  <td className="px-6 py-4 text-right">
                    {index === 0 ? (
                      <Badge size="sm" tone="primary">
                        Latest
                      </Badge>
                    ) : attempt.id === bestAttemptId ? (
                      <Badge size="sm" tone="success">
                        Best
                      </Badge>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
