import Link from "next/link";
import { buttonVariants } from "@/src/ui/button";
import { getHomeSnapshotForCurrentUser } from "@/src/features/dashboard/server/snapshot";
import { formatShortDate } from "@/src/features/dashboard/domain/continue";
import { QUIZ_SCORE_GOAL, TREND_WEEKS } from "@/src/features/dashboard/domain/trends";
import { TrendChart } from "@/src/features/dashboard/ui/trend-chart";
import { StreakPanel } from "@/src/features/dashboard/ui/streak-panel";

const sectionLabel = "text-meta font-medium text-faint";

export default async function HomePage() {
  const home = await getHomeSnapshotForCurrentUser();
  const { review, tasks, weeklyActivity, quizScores } = home;
  const now = new Date();

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5">
      <header className="flex h-8 items-baseline justify-between gap-4">
        <h1 className="text-title font-semibold tracking-[-0.01em] text-foreground">Home</h1>
        <p className="font-mono text-meta text-faint">{home.dateLabel}</p>
      </header>

      <section aria-labelledby="home-continue" className="flex flex-col gap-2.5">
        <h2 id="home-continue" className={sectionLabel}>
          Continue
        </h2>
        {home.continueItems.length === 0 ? (
          <p className="text-faint">
            {home.signedIn
              ? "Nothing to pick up yet. What you open in Library, Study, Research or a chat will show here."
              : "Sign in and what you were last working on will show here."}
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {home.continueItems.map((item, index) => (
              <li key={item.key} className="min-w-0">
                <Link
                  href={item.href}
                  className={[
                    "flex h-full min-h-[104px] flex-col gap-1.5 rounded-panel border p-3.5 transition-colors hover:border-border-stronger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                    // The newest one sits a step forward.
                    index === 0 ? "border-border-stronger bg-surface-2" : "border-border",
                  ].join(" ")}
                >
                  <span className="font-mono text-label text-faint">
                    {item.kind} · {formatShortDate(item.at, home.timeZone, now)}
                  </span>
                  <span className="line-clamp-2 text-reading leading-snug font-medium text-foreground">
                    {item.title}
                  </span>
                  <span className="mt-auto truncate text-meta text-faint">{item.status}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="home-up-next" className="overflow-hidden rounded-panel border border-border">
        <div className="flex flex-col gap-4 px-[18px] py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 id="home-up-next" className={sectionLabel}>
              Up next
            </h2>
            <p className="text-figure font-medium tracking-[-0.01em] text-foreground">{review.headline}</p>
            <p className="text-faint">{review.detail}</p>
          </div>
          {review.action ? (
            <Link
              href={review.action.href}
              className={buttonVariants({
                variant: review.action.primary ? "primary" : "secondary",
                className: "shrink-0 self-start sm:self-auto",
              })}
            >
              {review.action.label}
            </Link>
          ) : null}
        </div>
        {tasks.length > 0 ? (
          <ul>
            {tasks.map((task) => (
              <li
                key={task.key}
                className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-2.5 border-t border-border px-[18px] py-[11px]"
              >
                <span className="text-right font-mono text-foreground">{task.count}</span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-foreground">{task.label}</span>
                  <span className="truncate text-meta text-faint">{task.detail}</span>
                </span>
                <Link
                  href={task.href}
                  aria-label={`${task.action}: ${task.label}`}
                  className={buttonVariants({ variant: "secondary", size: "sm", className: "h-7 px-2.5 text-meta" })}
                >
                  {task.action}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <TrendChart
          title="Study actions per week"
          headline={String(weeklyActivity.total)}
          caption={`in the last ${TREND_WEEKS} weeks`}
          points={weeklyActivity.points}
          scale="count"
          description={describeWeekly(weeklyActivity.points)}
          columns={["Week of", "Actions"]}
          emptyText="Study across two weeks to see a trend here."
        />
        <TrendChart
          title="Quiz score by attempt"
          headline={quizScores.latest === null ? "–" : `${quizScores.latest}%`}
          caption={
            quizScores.average === null ? "no scored attempts yet" : `latest · average ${quizScores.average}%`
          }
          points={quizScores.points}
          scale="percent"
          goal={QUIZ_SCORE_GOAL}
          description={describeScores(quizScores.points)}
          columns={["Attempt", "Score"]}
          emptyText="Finish two quizzes to see your scores over time."
        />
      </div>

      <StreakPanel streak={home.streak} today={home.today} weeklyGoalDays={home.weeklyGoalDays} />
    </div>
  );
}

function describeWeekly(points: Array<{ value: number; valueWords: string }>) {
  if (points.length === 0) {
    return "";
  }

  const values = points.map((point) => point.value);

  return `Line chart of study actions per week over ${points.length} weeks, between ${Math.min(...values)} and ${Math.max(...values)} a week, ${points[points.length - 1].valueWords} in the latest week.`;
}

function describeScores(points: Array<{ value: number }>) {
  if (points.length === 0) {
    return "";
  }

  const values = points.map((point) => point.value);

  return `Line chart of quiz scores over the last ${points.length} attempts, between ${Math.min(...values)} and ${Math.max(...values)} percent, ${values[values.length - 1]} percent latest, with an ${QUIZ_SCORE_GOAL} percent goal line.`;
}
