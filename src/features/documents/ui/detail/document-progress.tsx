const WIDTH = 280;
const HEIGHT = 56;
const BASELINE = 50;
const TOP = 12;
const LEFT = 8;
const RIGHT = 262;

/**
 * Cards mastered, best quiz score and number of tries for one document, and
 * a small line of its quiz scores once there are two to join.
 */
export function DocumentProgress({
  masteredCount,
  cardCount,
  bestScorePercent,
  attemptCount,
  scores,
}: {
  masteredCount: number;
  cardCount: number;
  bestScorePercent: number | null;
  attemptCount: number;
  /** Scored attempts on this document's quiz, oldest first. */
  scores: number[];
}) {
  const stats = [
    { label: "Mastered", value: cardCount > 0 ? `${masteredCount}/${cardCount}` : "—" },
    { label: "Best quiz", value: bestScorePercent !== null ? `${bestScorePercent}%` : "—" },
    { label: "Quiz tries", value: String(attemptCount) },
  ];

  const step = scores.length > 1 ? (RIGHT - LEFT) / (scores.length - 1) : 0;
  const x = (index: number) => LEFT + index * step;
  const y = (score: number) => BASELINE - 4 - (score / 100) * (BASELINE - 4 - TOP);
  const path = scores.map((score, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)} ${y(score).toFixed(1)}`).join(" ");
  const last = scores.length - 1;

  return (
    <section aria-labelledby="document-progress" className="flex flex-col gap-3 border-b border-border px-5 py-[18px]">
      <h2 id="document-progress" className="text-meta font-medium text-faint">
        Your progress
      </h2>
      <dl className="grid grid-cols-3 gap-2">
        {stats.map((stat) => (
          <div key={stat.label} className="flex flex-col-reverse">
            <dt className="text-label text-faint">{stat.label}</dt>
            <dd className="font-mono text-[18px] text-foreground">{stat.value}</dd>
          </div>
        ))}
      </dl>
      {scores.length >= 2 ? (
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          role="img"
          aria-label={`Quiz scores for this document over ${scores.length} attempts: ${scores.join(", ")} percent`}
          className="block h-auto w-full max-w-[280px] overflow-visible"
        >
          <line x1={0} x2={WIDTH} y1={BASELINE} y2={BASELINE} className="stroke-border" strokeWidth={1} />
          <path d={path} fill="none" className="stroke-foreground" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          <circle cx={x(last)} cy={y(scores[last])} r={4} className="fill-foreground stroke-background" strokeWidth={2} />
          <text x={LEFT} y={BASELINE - 3} className="fill-faint font-mono text-[10px]">
            {scores[0]}%
          </text>
          <text x={x(last)} y={y(scores[last]) < 30 ? y(scores[last]) + 18 : y(scores[last]) - 8} textAnchor="middle" className="fill-foreground font-mono text-[10px]">
            {scores[last]}%
          </text>
        </svg>
      ) : null}
    </section>
  );
}
