import { shiftDays, toUtcDate } from "@/src/features/dashboard/domain/streak";
import type { TrendPoint } from "@/src/features/dashboard/domain/trends";
import type { DayKey } from "@/src/lib/time/zone";

/** Days the "cards reviewed" line covers, today included. */
export const REVIEW_CHART_DAYS = 30;

/** Days the "cards coming due" bars cover, today included. */
export const DUE_CHART_DAYS = 7;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function dayLabel(day: DayKey) {
  const date = toUtcDate(day);

  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

function cards(count: number) {
  return `${count} ${count === 1 ? "card" : "cards"}`;
}

export type DailyReviews = { points: TrendPoint[]; total: number };

/**
 * Cards reviewed per day, oldest first, ending today.
 *
 * `counts` holds one number per day in the student's own calendar: the
 * review action keeps a single progress event per local day and adds to it,
 * so the day keys are the student's days, not the server's.
 *
 * Days before the first review are left off rather than drawn as a flat
 * line, unless there are reviews from before the window, in which case the
 * quiet days are real and all thirty show.
 */
export function buildDailyReviews({
  today,
  counts,
  hasEarlierReviews,
  days = REVIEW_CHART_DAYS,
}: {
  today: DayKey;
  counts: ReadonlyMap<DayKey, number>;
  hasEarlierReviews: boolean;
  days?: number;
}): DailyReviews {
  const first = shiftDays(today, -(days - 1));
  const all = Array.from({ length: days }, (_, index) => {
    const day = shiftDays(first, index);

    return { day, value: counts.get(day) ?? 0 };
  });

  const firstActive = all.findIndex((entry) => entry.value > 0);
  const start = hasEarlierReviews ? 0 : firstActive === -1 ? all.length : firstActive;

  return {
    total: all.reduce((sum, entry) => sum + entry.value, 0),
    points: all.slice(start).map((entry) => ({
      label: dayLabel(entry.day),
      value: entry.value,
      detail: dayLabel(entry.day),
      valueText: String(entry.value),
      valueWords: cards(entry.value),
    })),
  };
}

export type DueForecast = { points: TrendPoint[]; total: number };

/**
 * Cards coming due each day for the next week, starting today.
 *
 * Today's bar also holds everything already overdue: those cards are due now,
 * and a forecast that left them out would show an empty today to someone
 * with a backlog. This is every due card, not the capped daily queue, so it
 * says how much is waiting rather than how much will be offered.
 */
export function buildDueForecast({
  today,
  dueByDay,
  days = DUE_CHART_DAYS,
}: {
  today: DayKey;
  dueByDay: ReadonlyMap<DayKey, number>;
  days?: number;
}): DueForecast {
  let overdue = 0;

  for (const [day, count] of dueByDay) {
    if (day < today) {
      overdue += count;
    }
  }

  const points = Array.from({ length: days }, (_, index) => {
    const day = shiftDays(today, index);
    const value = (dueByDay.get(day) ?? 0) + (index === 0 ? overdue : 0);
    const label = index === 0 ? "Today" : WEEKDAYS[toUtcDate(day).getUTCDay()];

    return {
      label,
      value,
      detail: index === 0 ? "Today" : `${label}, ${dayLabel(day)}`,
      valueText: String(value),
      valueWords: `${cards(value)} due`,
    };
  });

  return { points, total: points.reduce((sum, point) => sum + point.value, 0) };
}
