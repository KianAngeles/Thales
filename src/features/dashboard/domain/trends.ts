import {
  WEEK_START_OFFSET,
  type WeekStart,
} from "@/src/features/settings/domain/defaults";
import { shiftDays, toUtcDate } from "@/src/features/dashboard/domain/streak";
import type { DayKey } from "@/src/lib/time/zone";

/** How many weeks the study-actions chart covers, the current one included. */
export const TREND_WEEKS = 12;

/** How many scored quiz attempts the score chart covers. */
export const TREND_ATTEMPTS = 10;

/** A line needs two points. Below that the chart shows a quiet note instead. */
export const MIN_TREND_POINTS = 2;

/** The goal line on the quiz chart, in percent. */
export const QUIZ_SCORE_GOAL = 80;

export type TrendPoint = {
  /** Short axis and table label: "Nov 24", "#3". */
  label: string;
  value: number;
  /** The tooltip's first line: "Week of Nov 24", "#3 · Cell biology". */
  detail: string;
  /** The value as the table and the last-point label print it: "4", "72%". */
  valueText: string;
  /** The value in words, for the tooltip and screen readers: "4 actions". */
  valueWords: string;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatDayKey(day: DayKey) {
  const date = toUtcDate(day);

  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

export function hasEnoughPoints(points: readonly TrendPoint[]) {
  return points.length >= MIN_TREND_POINTS;
}

export type WeeklyActivity = {
  points: TrendPoint[];
  /** Study actions across the whole window, for the headline. */
  total: number;
};

/**
 * Study actions per week, oldest week first, ending with the week `today`
 * is in.
 *
 * Built from the same per-day counts as the activity heatmap. Those day keys
 * are already in the user's calendar (the query shifts each event into their
 * zone before cutting it into days), so a week here is the user's week, cut
 * on the weekday they chose to start it, and the chart can never disagree
 * with the squares below it.
 *
 * Weeks before the student's first activity are left off rather than drawn
 * as zeros, so someone who started last week sees two points, not ten flat
 * ones and a blip. Anyone with activity from before the window gets all of
 * it: those zeros are real quiet weeks.
 */
export function buildWeeklyActivity({
  today,
  counts,
  weekStartsOn,
  weeks = TREND_WEEKS,
}: {
  today: DayKey;
  counts: ReadonlyMap<DayKey, number>;
  weekStartsOn: WeekStart;
  weeks?: number;
}): WeeklyActivity {
  const positionInWeek =
    (toUtcDate(today).getUTCDay() - WEEK_START_OFFSET[weekStartsOn] + 7) % 7;
  const currentWeekStart = shiftDays(today, -positionInWeek);
  const firstWeekStart = shiftDays(currentWeekStart, -7 * (weeks - 1));

  const buckets: Array<{ start: DayKey; value: number }> = [];

  for (let index = 0; index < weeks; index += 1) {
    const start = shiftDays(firstWeekStart, index * 7);
    let value = 0;

    for (let offset = 0; offset < 7; offset += 1) {
      const day = shiftDays(start, offset);

      if (day > today) {
        break;
      }

      value += counts.get(day) ?? 0;
    }

    buckets.push({ start, value });
  }

  const hasEarlierActivity = [...counts].some(
    ([day, count]) => day < firstWeekStart && count > 0,
  );
  const firstActive = buckets.findIndex((bucket) => bucket.value > 0);
  const startIndex = hasEarlierActivity
    ? 0
    : firstActive === -1
      ? buckets.length
      : firstActive;

  return {
    total: buckets.reduce((sum, bucket) => sum + bucket.value, 0),
    points: buckets.slice(startIndex).map((bucket) => ({
      label: formatDayKey(bucket.start),
      value: bucket.value,
      detail: `Week of ${formatDayKey(bucket.start)}`,
      valueText: String(bucket.value),
      valueWords: `${bucket.value} ${bucket.value === 1 ? "action" : "actions"}`,
    })),
  };
}

export type ScoredAttemptInput = {
  id: string;
  correctAnswers: number;
  totalQuestions: number;
  createdAt: Date;
  /** What the quiz is called where the student would recognise it. */
  quizLabel: string;
};

export type QuizScoreTrend = {
  points: TrendPoint[];
  latest: number | null;
  average: number | null;
};

export function toScorePercent(correctAnswers: number, totalQuestions: number) {
  return Math.round((correctAnswers / totalQuestions) * 100);
}

/**
 * The last few scored attempts across every quiz, oldest first so the line
 * reads left to right in the order they were taken.
 *
 * An attempt with no questions has no score and is dropped rather than drawn
 * as 0%. Ties on the timestamp fall back to the id so the order is stable
 * between renders.
 */
export function buildQuizScoreTrend(
  attempts: readonly ScoredAttemptInput[],
  limit = TREND_ATTEMPTS,
): QuizScoreTrend {
  const ordered = attempts
    .filter((attempt) => attempt.totalQuestions > 0)
    // filter() already copied the array, so sorting it in place is safe.
    .sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
    )
    .slice(-limit);

  const points = ordered.map((attempt, index) => {
    const value = toScorePercent(attempt.correctAnswers, attempt.totalQuestions);

    return {
      label: `#${index + 1}`,
      value,
      detail: `#${index + 1} · ${attempt.quizLabel}`,
      valueText: `${value}%`,
      valueWords: `${value}% correct`,
    };
  });

  if (points.length === 0) {
    return { points, latest: null, average: null };
  }

  return {
    points,
    latest: points[points.length - 1].value,
    average: Math.round(
      points.reduce((sum, point) => sum + point.value, 0) / points.length,
    ),
  };
}
