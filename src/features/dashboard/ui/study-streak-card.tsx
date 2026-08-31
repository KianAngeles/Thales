import type { CSSProperties } from "react";
import { StreakGridScroller } from "@/src/features/dashboard/ui/streak-grid-scroller";
import {
  WEEK_START_OFFSET,
  type WeekStart,
} from "@/src/features/settings/domain/defaults";
import { Card, CardTitle } from "@/src/ui/card";
import {
  getStreakCellLabel,
  STREAK_WEEKS,
  type StreakLevel,
  type StudyStreak,
} from "@/src/features/dashboard/domain/streak";

const CELL_SIZE = 12;
const CELL_GAP = 4;
const MONTH_ROW_HEIGHT = 20;

// The day-cell grid below has no explicit column widths, so its implicit
// auto columns stretch to fill whatever width this wrapper is given — but
// never below this floor, past which the wrapper keeps a fixed minimum
// width and the scroller takes over instead of squeezing cells down to
// unreadable slivers.
const MIN_CELL_SIZE = 8;
const MIN_CELL_STEP = MIN_CELL_SIZE + CELL_GAP;
const MIN_GRID_WIDTH = STREAK_WEEKS * MIN_CELL_STEP - CELL_GAP;

// Empty days sit on the same neutral the rest of the dashboard uses for
// recessed surfaces; activity is the product's own blue, deepening as the day
// gets busier.
const levelClassNames: Record<StreakLevel, string> = {
  0: "bg-surface-strong",
  1: "bg-primary/25",
  2: "bg-primary/45",
  3: "bg-primary/70",
  4: "bg-primary",
};

// Every other row is labelled, starting one in from the top so the labels do
// not crowd the month row above them. Rotated with the week start rather than
// re-listed, so the labels can never disagree with the rows they sit beside.
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function getWeekdayLabels(weekStartsOn: WeekStart) {
  const offset = WEEK_START_OFFSET[weekStartsOn];

  return WEEKDAY_NAMES.map((_, row) =>
    row % 2 === 1 ? WEEKDAY_NAMES[(row + offset) % WEEKDAY_NAMES.length] : "",
  );
}

function pluralizeDays(count: number) {
  return count === 1 ? "day" : "days";
}

/**
 * This week against the user's weekly goal.
 *
 * The dots are decoration and marked `aria-hidden`: the same count is written
 * out beside them, so a screen reader gets the number rather than a row of
 * unlabelled shapes. Filled is clamped to the goal because there are only ever
 * as many dots as the goal asks for, while the sentence keeps the real count —
 * six active days against a goal of three is worth saying out loud, and
 * silently reporting it as three would make the goal a ceiling.
 */
function WeeklyGoalMeter({
  activeDays,
  goalDays,
}: {
  activeDays: number;
  goalDays: number;
}) {
  const met = activeDays >= goalDays;
  const filled = Math.min(activeDays, goalDays);

  return (
    <p className="mt-4 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-sm text-muted">
      <span className="font-medium text-foreground">This week</span>
      <span className="flex gap-1" aria-hidden="true">
        {Array.from({ length: goalDays }, (_, index) => (
          <span
            key={index}
            className={`size-2.5 rounded-full ${
              index < filled ? "bg-primary" : "bg-surface-strong"
            }`}
          />
        ))}
      </span>
      <span>
        {met
          ? `Goal met — ${activeDays} active ${pluralizeDays(activeDays)}.`
          : `${activeDays} of ${goalDays} ${pluralizeDays(goalDays)}.`}
      </span>
    </p>
  );
}

function LegendSwatch({ level }: { level: StreakLevel }) {
  return (
    <span
      className={`rounded-[3px] ${levelClassNames[level]}`}
      style={{ width: CELL_SIZE, height: CELL_SIZE }}
    />
  );
}

export function StudyStreakCard({
  streak,
  weekStartsOn,
  weeklyGoalDays,
}: {
  streak: StudyStreak;
  weekStartsOn: WeekStart;
  weeklyGoalDays: number;
}) {
  const {
    currentStreak,
    longestStreak,
    totalActions,
    activeDays,
    currentWeekActiveDays,
  } = streak;
  const weekdayLabels = getWeekdayLabels(weekStartsOn);

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-6">
        <div>
          <CardTitle>Study streak</CardTitle>
          <p className="mt-4 flex items-baseline gap-2.5">
            <span className="font-serif text-5xl leading-none text-foreground">
              {currentStreak}
            </span>
            <span className="text-base font-semibold text-muted">
              {pluralizeDays(currentStreak)} in a row
            </span>
          </p>
          <p className="mt-3 text-sm leading-6 text-muted">
            {currentStreak === 0
              ? `Nothing running right now — one study action today starts a new streak. Longest run so far: ${longestStreak} ${pluralizeDays(longestStreak)}.`
              : `Longest run ${longestStreak} ${pluralizeDays(longestStreak)} · ${totalActions} study actions across ${activeDays} ${pluralizeDays(activeDays)} this year.`}
          </p>
          <WeeklyGoalMeter
            activeDays={currentWeekActiveDays}
            goalDays={weeklyGoalDays}
          />
        </div>

        <div
          className="flex items-center gap-2 text-xs text-muted"
          aria-hidden="true"
        >
          <span>Less</span>
          <span className="flex gap-1">
            <LegendSwatch level={0} />
            <LegendSwatch level={1} />
            <LegendSwatch level={2} />
            <LegendSwatch level={3} />
            <LegendSwatch level={4} />
          </span>
          <span>More</span>
        </div>
      </div>

      <p className="sr-only">
        {activeDays} {pluralizeDays(activeDays)} of study activity in the last
        year, {totalActions} actions in total. {currentWeekActiveDays} of a goal
        of {weeklyGoalDays} {pluralizeDays(weeklyGoalDays)} so far this week.
        Days with activity are listed below.
      </p>

      <div className="mt-8 flex gap-2.5">
        <div
          className="grid shrink-0"
          style={{
            gridTemplateRows: `repeat(7, ${CELL_SIZE}px)`,
            rowGap: `${CELL_GAP}px`,
            paddingTop: MONTH_ROW_HEIGHT,
          }}
          aria-hidden="true"
        >
          {weekdayLabels.map((label, index) => (
            <span
              key={index}
              className="text-[11px] leading-[12px] text-muted"
            >
              {label}
            </span>
          ))}
        </div>

        <StreakGridScroller>
          <div className="w-full" style={{ minWidth: MIN_GRID_WIDTH }}>
            <div
              className="relative"
              style={{ height: MONTH_ROW_HEIGHT }}
              aria-hidden="true"
            >
              {streak.months.map((month) => (
                <span
                  key={`${month.label}-${month.weekIndex}`}
                  className="absolute top-0 text-[11px] text-muted"
                  style={{ left: `${(month.weekIndex / STREAK_WEEKS) * 100}%` }}
                >
                  {month.label}
                </span>
              ))}
            </div>

            <div
              className="grid grid-flow-col"
              style={{
                gridTemplateRows: `repeat(7, ${CELL_SIZE}px)`,
                gap: `${CELL_GAP}px`,
              }}
            >
              {streak.weeks.map((week, weekIndex) =>
                week.map((cell) => {
                  if (cell.isFuture) {
                    return <span key={cell.day} aria-hidden="true" />;
                  }

                  const isFilled = cell.count > 0;
                  const label = getStreakCellLabel(cell);

                  return (
                    <span
                      key={cell.day}
                      className={[
                        "rounded-[3px]",
                        levelClassNames[cell.level],
                        isFilled
                          ? "streak-cell-filled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      style={
                        {
                          "--streak-week": weekIndex,
                        } as CSSProperties
                      }
                      title={label}
                      // Only days that actually hold something are reachable.
                      // Putting all 371 squares in the tab order would bury
                      // the rest of the dashboard behind an empty calendar.
                      {...(isFilled
                        ? { tabIndex: 0, role: "img", "aria-label": label }
                        : { "aria-hidden": true })}
                    />
                  );
                }),
              )}
            </div>
          </div>
        </StreakGridScroller>
      </div>
    </Card>
  );
}
