const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
});

type Attempt = {
  correctAnswers: number;
  totalQuestions: number;
  createdAt: Date | string;
};

function getPercentage(attempt: Attempt) {
  if (attempt.totalQuestions === 0) {
    return 0;
  }

  return Math.round((attempt.correctAnswers / attempt.totalQuestions) * 100);
}

function formatDate(value: Date | string) {
  return dateFormatter.format(typeof value === "string" ? new Date(value) : value);
}

// viewBox coordinates, not pixels — the SVG scales to whatever width its
// container gives it.
const viewWidth = 100;
const viewHeight = 32;
const paddingX = 4;
const paddingY = 5;

export function QuizScoreTrend({ attempts }: { attempts: Attempt[] }) {
  if (attempts.length < 2) {
    return null;
  }

  // Fetched most-recent-first; a trend reads left-to-right as "over time."
  const chronological = [...attempts].reverse();
  const percentages = chronological.map(getPercentage);

  const best = Math.max(...percentages);
  const average = Math.round(
    percentages.reduce((sum, value) => sum + value, 0) / percentages.length,
  );

  const latest = percentages[percentages.length - 1];
  const previous = percentages[percentages.length - 2];
  const delta = latest - previous;
  const deltaTone =
    delta > 0 ? "text-success" : delta < 0 ? "text-error" : "text-muted";
  const deltaLabel =
    delta === 0
      ? "Even with last attempt"
      : `${delta > 0 ? "+" : ""}${delta}% vs last attempt`;

  const min = Math.min(...percentages);
  const max = Math.max(...percentages);
  const range = max - min;
  const plotWidth = viewWidth - paddingX * 2;
  const plotHeight = viewHeight - paddingY * 2;

  const points = percentages.map((value, index) => {
    const x =
      percentages.length === 1
        ? viewWidth / 2
        : paddingX + (index / (percentages.length - 1)) * plotWidth;
    const y =
      range === 0
        ? viewHeight / 2
        : paddingY + (1 - (value - min) / range) * plotHeight;

    return {
      x,
      y,
      value,
      tooltip: `${value}% — ${formatDate(chronological[index].createdAt)}`,
    };
  });

  const linePath = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)},${point.y.toFixed(2)}`)
    .join(" ");

  return (
    <div className="mb-5 space-y-4">
      <div className="grid grid-cols-3 gap-3 sm:flex sm:flex-wrap sm:gap-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
            Best
          </p>
          <p className="mt-1 font-serif text-2xl text-foreground">{best}%</p>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
            Average
          </p>
          <p className="mt-1 font-serif text-2xl text-foreground">{average}%</p>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
            Attempts
          </p>
          <p className="mt-1 font-serif text-2xl text-foreground">
            {attempts.length}
          </p>
        </div>
        <div className="col-span-3 sm:ml-auto sm:self-end">
          <span className={["text-sm font-semibold", deltaTone].join(" ")}>
            {deltaLabel}
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${viewWidth} ${viewHeight}`}
        preserveAspectRatio="none"
        className="h-10 w-full text-primary"
        aria-hidden="true"
      >
        <path
          d={linePath}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {points.map((point, index) => (
          <g key={index}>
            <title>{point.tooltip}</title>
            <circle cx={point.x} cy={point.y} r="3.5" fill="transparent" />
            <circle cx={point.x} cy={point.y} r="1.6" fill="currentColor" />
          </g>
        ))}
      </svg>
    </div>
  );
}
