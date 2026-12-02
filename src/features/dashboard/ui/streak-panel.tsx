import type { CSSProperties } from "react";
import { StreakGridScroller } from "@/src/features/dashboard/ui/streak-grid-scroller";
import {
  countActiveDaysThisYear,
  getStreakCellLabel,
  STREAK_WEEKS,
  toUtcDate,
  type StreakLevel,
  type StudyStreak,
} from "@/src/features/dashboard/domain/streak";
import type { DayKey } from "@/src/lib/time/zone";

const CELL_HEIGHT = 12;
const CELL_GAP = 3;
const MONTH_ROW_HEIGHT = 16;

// Below this the cells would turn to slivers, so the grid keeps a floor and
// scrolls sideways instead (phones).
const MIN_GRID_WIDTH = STREAK_WEEKS * (8 + CELL_GAP) - CELL_GAP;

// Four steps of the gray ramp, the same tokens in both themes: empty, then
// border-stronger, disabled and text for busier days. The domain keeps five
// levels (its thresholds are tested), and the two busiest share the top step.
const levelClassNames: Record<StreakLevel, string> = {
  0: "bg-active",
  1: "bg-border-stronger",
  2: "bg-disabled",
  3: "bg-foreground",
  4: "bg-foreground",
};

const legendLevels: StreakLevel[] = [0, 1, 2, 3];

const WEEKDAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];

function days(count: number) {
  return count === 1 ? "day" : "days";
}

/**
 * The streak, this week against the goal, the longest run, the days studied
 * this year, and the year of activity beneath them.
 */
export function StreakPanel({
  streak,
  today,
  weeklyGoalDays,
}: {
  streak: StudyStreak;
  today: DayKey;
  weeklyGoalDays: number;
}) {
  const { currentStreak, longestStreak, totalActions, activeDays, currentWeekActiveDays } = streak;
  // The grid ends on the last day of the current week, cut on the weekday the
  // student chose, so its last column already is "this week".
  const thisWeek = streak.weeks[STREAK_WEEKS - 1];
  const daysThisYear = countActiveDaysThisYear(streak, today);
  const goalMet = currentWeekActiveDays >= weeklyGoalDays;

  return (
    <section
      aria-labelledby="home-streak"
      className="flex flex-col gap-3.5 rounded-panel border border-border px-[18px] py-4"
    >
      <h2 id="home-streak" className="text-meta font-medium text-faint">
        Streak
      </h2>

      <div className="flex flex-wrap items-end gap-x-10 gap-y-5 border-b border-border pb-3.5">
        <p className="flex items-baseline gap-2">
          <span className="font-mono text-[40px] leading-none font-medium text-foreground">
            {currentStreak}
          </span>
          <span className="text-muted">{days(currentStreak)} in a row</span>
        </p>

        <div className="flex flex-col gap-1.5">
          <p className="text-meta text-faint">
            {goalMet
              ? `This week · goal met, ${currentWeekActiveDays} ${days(currentWeekActiveDays)}`
              : `This week · ${currentWeekActiveDays} of ${weeklyGoalDays} ${days(weeklyGoalDays)}`}
          </p>
          <div className="flex gap-1.5" aria-hidden="true">
            {thisWeek.map((cell) => (
              <span key={cell.day} className="flex flex-col items-center gap-1">
                <span
                  className={[
                    "size-[22px] rounded-row",
                    cell.count > 0 ? "bg-foreground" : "border border-border-stronger",
                    cell.isFuture ? "opacity-50" : "",
                  ].join(" ")}
                />
                <span className="font-mono text-[10px] text-faint">
                  {WEEKDAY_LETTERS[toUtcDate(cell.day).getUTCDay()]}
                </span>
              </span>
            ))}
          </div>
        </div>

        <p className="flex flex-col">
          <span className="font-mono text-[15px] text-foreground">
            {longestStreak} {days(longestStreak)}
          </span>
          <span className="text-meta text-faint">Longest run</span>
        </p>
        <p className="flex flex-col">
          <span className="font-mono text-[15px] text-foreground">{daysThisYear}</span>
          <span className="text-meta text-faint">Days studied this year</span>
        </p>
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-meta font-medium text-faint">
          Activity · {totalActions} study {totalActions === 1 ? "action" : "actions"} across{" "}
          {activeDays} {days(activeDays)} in the last year
        </h3>
        <div className="flex items-center gap-1 text-label text-faint" aria-hidden="true">
          <span>Less</span>
          {legendLevels.map((level) => (
            <span key={level} className={`size-2.5 rounded-[2px] ${levelClassNames[level]}`} />
          ))}
          <span>More</span>
        </div>
      </div>

      <StreakGridScroller>
        <div className="w-full" style={{ minWidth: MIN_GRID_WIDTH }}>
          <div className="relative" style={{ height: MONTH_ROW_HEIGHT }} aria-hidden="true">
            {streak.months.map((month) => (
              <span
                key={`${month.label}-${month.weekIndex}`}
                className="absolute top-0 font-mono text-[10px] text-faint"
                style={{ left: `${(month.weekIndex / STREAK_WEEKS) * 100}%` }}
              >
                {month.label}
              </span>
            ))}
          </div>

          <div
            className="grid grid-flow-col"
            style={{ gridTemplateRows: `repeat(7, ${CELL_HEIGHT}px)`, gap: `${CELL_GAP}px` }}
          >
            {streak.weeks.map((week, weekIndex) =>
              week.map((cell) => {
                if (cell.isFuture) {
                  return <span key={cell.day} aria-hidden="true" />;
                }

                const filled = cell.count > 0;
                const label = getStreakCellLabel(cell);

                return (
                  <span
                    key={cell.day}
                    className={[
                      "rounded-[2px]",
                      levelClassNames[cell.level],
                      filled
                        ? "streak-cell-filled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        : "",
                    ].join(" ")}
                    style={{ "--streak-week": weekIndex } as CSSProperties}
                    title={label}
                    // Only days that hold something are reachable; all 371
                    // squares in the tab order would bury the rest of Home.
                    {...(filled
                      ? { tabIndex: 0, role: "img", "aria-label": label }
                      : { "aria-hidden": true })}
                  />
                );
              }),
            )}
          </div>
        </div>
      </StreakGridScroller>

      <p className="sr-only">
        {activeDays} {days(activeDays)} of study activity in the last year, {totalActions} actions in
        total. Days with activity can be reached with the Tab key.
      </p>
    </section>
  );
}
