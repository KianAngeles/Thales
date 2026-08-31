import { formatDisplayDate, formatShortDate } from "@/src/ui/format/dates";
import { getScorePercentage } from "@/src/features/quizzes/domain/library";

type Attempt = {
  correctAnswers: number;
  totalQuestions: number;
  createdAt: Date | string;
};

function getPercentage(attempt: Attempt) {
  return getScorePercentage(attempt.correctAnswers, attempt.totalQuestions);
}

/**
 * Best, average and the change since last time — the numbers both the setup
 * card and the attempt-history screen put above the chart. Pure, so the two
 * surfaces cannot drift into reporting different figures for the same set.
 */
export function summarizeAttemptScores(attempts: Attempt[]) {
  if (attempts.length === 0) {
    return null;
  }

  // Fetched most-recent-first; a trend reads left-to-right as "over time."
  const chronological = [...attempts].reverse();
  const percentages = chronological.map(getPercentage);
  const latest = percentages[percentages.length - 1];
  const previous =
    percentages.length > 1 ? percentages[percentages.length - 2] : null;

  return {
    chronological,
    percentages,
    best: Math.max(...percentages),
    average: Math.round(
      percentages.reduce((sum, value) => sum + value, 0) / percentages.length,
    ),
    latest,
    delta: previous === null ? null : latest - previous,
    attemptCount: attempts.length,
  };
}

export function getDeltaLabel(delta: number) {
  if (delta === 0) {
    return "Even with last attempt";
  }

  return `${delta > 0 ? "+" : ""}${delta}% vs last attempt`;
}

export function getDeltaToneClassName(delta: number) {
  if (delta > 0) {
    return "text-success";
  }

  return delta < 0 ? "text-error" : "text-muted";
}

// viewBox coordinates, not pixels — the SVG scales to whatever width its
// container gives it.
const viewWidth = 100;
const paddingX = 4;

type QuizScoreChartProps = {
  attempts: Attempt[];
  /**
   * `compact` is the sparkline that sits in a side panel. `full` is the
   * charted version on the attempt-history screen: gridlines, taller, and
   * with the dates written underneath.
   */
  variant?: "compact" | "full";
};

export function QuizScoreChart({
  attempts,
  variant = "compact",
}: QuizScoreChartProps) {
  const summary = summarizeAttemptScores(attempts);

  // One attempt is a dot, not a trend, and there is nothing to compare it to.
  if (!summary || summary.percentages.length < 2) {
    return null;
  }

  const full = variant === "full";
  const viewHeight = full ? 40 : 32;
  const paddingY = full ? 6 : 5;
  const { percentages, chronological } = summary;

  const min = Math.min(...percentages);
  const max = Math.max(...percentages);
  const range = max - min;
  const plotWidth = viewWidth - paddingX * 2;
  const plotHeight = viewHeight - paddingY * 2;

  const points = percentages.map((value, index) => ({
    x: paddingX + (index / (percentages.length - 1)) * plotWidth,
    // A flat run has no range to spread over, so it draws down the middle
    // rather than dividing by zero.
    y:
      range === 0
        ? viewHeight / 2
        : paddingY + (1 - (value - min) / range) * plotHeight,
    value,
    tooltip: `${value}% — ${formatDisplayDate(chronological[index].createdAt)}`,
  }));

  const linePath = points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"}${point.x.toFixed(2)},${point.y.toFixed(2)}`,
    )
    .join(" ");

  return (
    <div>
      <svg
        viewBox={`0 0 ${viewWidth} ${viewHeight}`}
        preserveAspectRatio="none"
        className={[
          "w-full text-primary",
          full ? "h-36" : "h-11",
        ].join(" ")}
        aria-hidden="true"
      >
        {full
          ? [0.25, 0.5, 0.75].map((fraction) => (
              <line
                key={fraction}
                x1="0"
                x2={viewWidth}
                y1={viewHeight * fraction}
                y2={viewHeight * fraction}
                stroke="color-mix(in srgb, var(--foreground) 8%, transparent)"
                strokeWidth="0.4"
              />
            ))
          : null}
        <path
          d={linePath}
          fill="none"
          stroke="currentColor"
          strokeWidth={full ? "1.2" : "2"}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {points.map((point, index) => (
          <g key={index}>
            <title>{point.tooltip}</title>
            <circle cx={point.x} cy={point.y} r="3.5" fill="transparent" />
            <circle cx={point.x} cy={point.y} r={full ? "1.4" : "1.6"} fill="currentColor" />
          </g>
        ))}
      </svg>

      {full ? (
        <div className="mt-2 flex justify-between text-xs text-muted">
          {chronological.map((attempt, index) => (
            <span key={index}>
              {formatShortDate(attempt.createdAt)} · {percentages[index]}%
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
