import {
  WEEK_START_OFFSET,
  type WeekStart,
} from "@/src/features/settings/domain/defaults";
import type { DayKey } from "@/src/lib/time/zone";

// A GitHub-shaped contribution grid: 53 columns of 7 days, always ending on the
// last day of the current week so the columns stay aligned mid-week.
//
// Which day is on top is the user's choice. Only the grouping moves with it —
// the same days, the same counts, cut into columns one row further along.
export const STREAK_WEEKS = 53;
const DAYS_PER_WEEK = 7;
export const STREAK_WINDOW_DAYS = STREAK_WEEKS * DAYS_PER_WEEK;

// Queried slightly wider than the grid so the current streak can be traced
// back past the first column, and so no time-zone shift can clip the edge.
export const STREAK_QUERY_DAYS = STREAK_WINDOW_DAYS + 9;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export type StreakLevel = 0 | 1 | 2 | 3 | 4;

export type StreakCell = {
  day: DayKey;
  count: number;
  level: StreakLevel;
  // Days after today in the final column. Rendered blank to hold the grid's
  // shape rather than dropped, which would ragged the last week.
  isFuture: boolean;
};

export type StreakMonthLabel = {
  label: string;
  weekIndex: number;
};

export type StudyStreak = {
  weeks: StreakCell[][];
  months: StreakMonthLabel[];
  currentStreak: number;
  longestStreak: number;
  totalActions: number;
  activeDays: number;
  /**
   * Active days in the week the user is standing in, which the weekly goal is
   * measured against.
   *
   * Read off the last column rather than counted separately: the grid always
   * ends on the last day of the current week, so that column already is this
   * week, cut on whichever day the user chose to start it. Counting it again
   * from the raw map would be a second definition of "this week" to keep in
   * step with `weekStartsOn`.
   */
  currentWeekActiveDays: number;
};

export function toUtcDate(day: DayKey) {
  const [year, month, date] = day.split("-").map(Number);

  return new Date(Date.UTC(year, month - 1, date));
}

function toDayKey(date: Date): DayKey {
  return date.toISOString().slice(0, 10);
}

// Calendar arithmetic is done in UTC on purpose: the day keys already carry
// the user's local calendar, and UTC has no DST to make "add one day"
// ambiguous.
export function shiftDays(day: DayKey, amount: number): DayKey {
  return toDayKey(new Date(toUtcDate(day).getTime() + amount * MS_PER_DAY));
}

// Fixed thresholds rather than GitHub's quartiles. Study volume is low and
// lumpy — one or two actions on a normal day — and quartiles over a sparse
// set darken a square for no reason a person would recognize.
function getLevel(count: number): StreakLevel {
  if (count <= 0) {
    return 0;
  }

  if (count === 1) {
    return 1;
  }

  if (count <= 3) {
    return 2;
  }

  if (count <= 6) {
    return 3;
  }

  return 4;
}

function countStreakBackFrom(startDay: DayKey, counts: Map<DayKey, number>) {
  let streak = 0;
  let cursor = startDay;

  while ((counts.get(cursor) ?? 0) > 0) {
    streak += 1;
    cursor = shiftDays(cursor, -1);
  }

  return streak;
}

export function buildStudyStreak({
  today,
  counts,
  weekStartsOn = "sun",
}: {
  today: DayKey;
  counts: Map<DayKey, number>;
  /**
   * Defaults to Sunday, which is what the grid was built as. Signed-out and
   * fallback renders have no preference to read and must keep that shape.
   */
  weekStartsOn?: WeekStart;
}): StudyStreak {
  // getUTCDay counts from Sunday, so a week starting on Monday is the same
  // number rotated back one place.
  const weekdayOfToday = toUtcDate(today).getUTCDay();
  const positionInWeek =
    (weekdayOfToday - WEEK_START_OFFSET[weekStartsOn] + DAYS_PER_WEEK) %
    DAYS_PER_WEEK;
  const lastDay = shiftDays(today, DAYS_PER_WEEK - 1 - positionInWeek);
  const firstDay = shiftDays(lastDay, -(STREAK_WINDOW_DAYS - 1));

  const weeks: StreakCell[][] = [];
  const months: StreakMonthLabel[] = [];
  let totalActions = 0;
  let activeDays = 0;
  let previousMonth = -1;
  let cursor = firstDay;

  for (let weekIndex = 0; weekIndex < STREAK_WEEKS; weekIndex += 1) {
    const week: StreakCell[] = [];

    for (let dayOfWeek = 0; dayOfWeek < DAYS_PER_WEEK; dayOfWeek += 1) {
      const isFuture = cursor > today;
      const count = isFuture ? 0 : (counts.get(cursor) ?? 0);

      if (!isFuture) {
        totalActions += count;

        if (count > 0) {
          activeDays += 1;
        }
      }

      week.push({
        day: cursor,
        count,
        level: getLevel(count),
        isFuture,
      });

      cursor = shiftDays(cursor, 1);
    }

    weeks.push(week);

    // A month is labelled above the first column that starts inside it. The
    // last column is skipped because its label would run past the grid.
    const month = toUtcDate(week[0].day).getUTCMonth();

    if (month !== previousMonth && weekIndex < STREAK_WEEKS - 1) {
      months.push({ label: MONTH_LABELS[month], weekIndex });
      previousMonth = month;
    }
  }

  // Today counts once it has activity, but an empty today does not break the
  // streak — at 12:01am nobody has studied yet, and showing a zero would read
  // as a loss rather than a day still ahead of them.
  const currentStreak =
    (counts.get(today) ?? 0) > 0
      ? countStreakBackFrom(today, counts)
      : countStreakBackFrom(shiftDays(today, -1), counts);

  let longestStreak = 0;
  let run = 0;

  for (const cell of weeks.flat()) {
    if (cell.isFuture) {
      continue;
    }

    run = cell.count > 0 ? run + 1 : 0;
    longestStreak = Math.max(longestStreak, run);
  }

  // The last column is the current week by construction — `lastDay` above is
  // the end of it — so the days still ahead are already marked `isFuture` and
  // drop out without any second look at today.
  const currentWeekActiveDays = weeks[STREAK_WEEKS - 1].filter(
    (cell) => !cell.isFuture && cell.count > 0,
  ).length;

  return {
    weeks,
    months,
    currentStreak,
    longestStreak: Math.max(longestStreak, currentStreak),
    totalActions,
    activeDays,
    currentWeekActiveDays,
  };
}

export function formatStreakDayLabel(day: DayKey) {
  const date = toUtcDate(day);

  return `${MONTH_LABELS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

export function getStreakCellLabel(cell: StreakCell) {
  const dayLabel = formatStreakDayLabel(cell.day);

  if (cell.count === 0) {
    return `No study activity on ${dayLabel}`;
  }

  return `${cell.count} study ${cell.count === 1 ? "action" : "actions"} on ${dayLabel}`;
}

/**
 * Days with activity in the calendar year `today` falls in.
 *
 * Read off the grid rather than queried: 53 weeks always reach back past
 * 1 January, so every day of this year is already in it.
 */
export function countActiveDaysThisYear(streak: StudyStreak, today: DayKey) {
  const yearPrefix = today.slice(0, 5);

  return streak.weeks
    .flat()
    .filter((cell) => !cell.isFuture && cell.count > 0 && cell.day.startsWith(yearPrefix))
    .length;
}
