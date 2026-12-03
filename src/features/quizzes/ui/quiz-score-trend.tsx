import { formatDisplayDate } from "@/src/ui/format/dates";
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

// viewBox coordinates, not pixels — the SVG scales to whatever width its
// container gives it.
const viewWidth = 100;
const paddingX = 4;

/**
 * The sparkline beside a quiz's setup: one line through every attempt's
 * score, oldest first. The attempt-history screen draws the full chart with
 * the shared trend chart instead, which has the axis, tooltip and table.
 */
export function QuizScoreChart({ attempts }: { attempts: Attempt[] }) {
  const summary = summarizeAttemptScores(attempts);

  // One attempt is a dot, not a trend, and there is nothing to compare it to.
  if (!summary || summary.percentages.length < 2) {
    return null;
  }

  const viewHeight = 32;
  const paddingY = 5;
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
    y: range === 0 ? viewHeight / 2 : paddingY + (1 - (value - min) / range) * plotHeight,
    tooltip: `${value}% — ${formatDisplayDate(chronological[index].createdAt)}`,
  }));

  const linePath = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)},${point.y.toFixed(2)}`)
    .join(" ");

  return (
    <svg
      viewBox={`0 0 ${viewWidth} ${viewHeight}`}
      preserveAspectRatio="none"
      className="h-11 w-full text-foreground"
      aria-hidden="true"
    >
      <path
        d={linePath}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      {points.map((point, index) => (
        <g key={index}>
          <title>{point.tooltip}</title>
          <circle cx={point.x} cy={point.y} r="3.5" fill="transparent" />
        </g>
      ))}
    </svg>
  );
}
