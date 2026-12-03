"use client";

import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { EmptyState } from "@/src/ui/empty-state";
import { StatStrip } from "@/src/ui/stat-strip";
import { formatDateTime, formatDisplayDate, formatDuration } from "@/src/ui/format/dates";
import { TrendChart } from "@/src/features/dashboard/ui/trend-chart";
import type { TrendPoint } from "@/src/features/dashboard/domain/trends";
import { getScorePercentage } from "@/src/features/quizzes/domain/library";
import { normalizeStoredAnswers } from "@/src/features/quizzes/domain/answers";
import { getDeltaLabel, summarizeAttemptScores } from "@/src/features/quizzes/ui/quiz-score-trend";

type Attempt = {
  id: string;
  correctAnswers: number;
  totalQuestions: number;
  createdAt: Date | string;
  answers: unknown;
};

/**
 * Total time on an attempt, or null when it predates per-question timing.
 * Older rows show a dash rather than a confident "0s".
 */
function getElapsedLabel(attempt: Attempt) {
  const timed = Object.values(normalizeStoredAnswers(attempt.answers)).filter((answer) => answer.elapsedMs !== null);

  if (timed.length === 0) {
    return null;
  }

  return formatDuration(timed.reduce((sum, answer) => sum + (answer.elapsedMs ?? 0), 0));
}

type QuizAttemptHistoryProps = {
  quizSet: { title: string; attempts: Attempt[] };
  onOpenAttempt: (attemptId: string) => void;
  onStartFresh: () => void;
};

/**
 * Every saved attempt at one quiz: the headline numbers, the score over time
 * and the attempts themselves, newest first. Monochrome throughout: a lower
 * score is not a warning, so nothing here turns amber.
 */
export function QuizAttemptHistory({ quizSet, onOpenAttempt, onStartFresh }: QuizAttemptHistoryProps) {
  const scores = summarizeAttemptScores(quizSet.attempts);

  if (!scores) {
    return (
      <EmptyState
        title="No attempts yet"
        description="Finish this quiz once and every scored attempt collects here, with how your score moves over time."
        action={<Button onClick={onStartFresh}>Start the quiz</Button>}
      />
    );
  }

  // Only the first attempt reaching the best score is tagged, so a tie does
  // not label two rows "Best".
  const bestAttemptId = [...quizSet.attempts]
    .reverse()
    .find((attempt) => getScorePercentage(attempt.correctAnswers, attempt.totalQuestions) === scores.best)?.id;

  const points: TrendPoint[] = scores.chronological.map((attempt, index) => {
    const percent = scores.percentages[index];

    return {
      label: `#${index + 1}`,
      value: percent,
      detail: `#${index + 1} · ${formatDisplayDate(attempt.createdAt)}`,
      valueText: `${percent}%`,
      valueWords: `${percent}%, ${attempt.correctAnswers} of ${attempt.totalQuestions} right`,
    };
  });

  return (
    <div className="flex flex-col gap-4">
      <StatStrip
        stats={[
          { label: "Best", value: `${scores.best}%` },
          { label: "Average", value: `${scores.average}%` },
          { label: "Attempts", value: scores.attemptCount },
          {
            label: "Since last time",
            value: scores.delta === null ? "—" : `${scores.delta > 0 ? "+" : ""}${scores.delta}%`,
          },
        ]}
      />

      <TrendChart
        title="Score per attempt"
        headline={`${scores.latest}%`}
        caption={scores.delta === null ? "latest attempt" : `latest · ${getDeltaLabel(scores.delta).toLowerCase()}`}
        points={points}
        scale="percent"
        description={`Line chart of your score on each of ${points.length} attempts, from ${scores.percentages[0]}% to ${scores.latest}%.`}
        columns={["Attempt", "Score"]}
        emptyText="Take this quiz again to see your score move."
        tableMaxHeight={150}
      />

      <section aria-labelledby="attempt-list" className="overflow-x-auto rounded-panel border border-border">
        <table className="w-full min-w-[520px] border-collapse text-left">
          <caption id="attempt-list" className="bg-surface px-4 py-3 text-left text-meta font-medium text-faint">
            Every saved attempt, newest first
          </caption>
          <thead>
            <tr className="border-t border-border text-meta text-faint">
              <th scope="col" className="px-4 py-2 font-medium">
                Submitted
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Score
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Right
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Time
              </th>
              <th scope="col" className="px-4 py-2">
                <span className="sr-only">Marker</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {quizSet.attempts.map((attempt, index) => {
              const percentage = getScorePercentage(attempt.correctAnswers, attempt.totalQuestions);
              const elapsed = getElapsedLabel(attempt);

              return (
                <tr key={attempt.id} className="border-t border-border hover:bg-surface">
                  <th scope="row" className="px-4 py-2.5 font-normal">
                    <button
                      type="button"
                      onClick={() => onOpenAttempt(attempt.id)}
                      className="rounded-row text-left text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {formatDateTime(attempt.createdAt)}
                    </button>
                  </th>
                  <td className="px-4 py-2.5 text-right font-mono text-foreground">{percentage}%</td>
                  <td className="px-4 py-2.5 text-right font-mono text-muted">
                    {attempt.correctAnswers} / {attempt.totalQuestions}
                  </td>
                  {/* Attempts submitted before per-question timing existed
                      have nothing to report here. */}
                  <td className="px-4 py-2.5 text-right font-mono text-muted">{elapsed ?? "—"}</td>
                  <td className="px-4 py-2.5 text-right">
                    {index === 0 ? (
                      <Badge size="sm">Latest</Badge>
                    ) : attempt.id === bestAttemptId ? (
                      <Badge size="sm" tone="primary">
                        Best
                      </Badge>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
