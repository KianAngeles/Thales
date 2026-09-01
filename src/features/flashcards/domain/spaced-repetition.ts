// Classic SM-2. Quality is mapped from a 4-button Anki-style rating rather
// than exposed as a raw 0-5 scale, since nobody wants to grade their own
// recall out of six.
export const reviewRatings = ["again", "hard", "good", "easy"] as const;
export type ReviewRating = (typeof reviewRatings)[number];

const reviewRatingSet = new Set<unknown>(reviewRatings);

/** Runtime guard for Server Actions and any other untyped transport boundary. */
export function isReviewRating(value: unknown): value is ReviewRating {
  return reviewRatingSet.has(value);
}

export type ScheduleState = {
  intervalDays: number;
  easeFactor: number;
  repetitions: number;
};

/**
 * Where a card starts, and where a scheduling reset sends it back to.
 *
 * Written out here rather than left to the column defaults in the schema:
 * those only apply to a row being created, so an update that restores a card
 * has to name every value itself. Keep in step with `Flashcard` in
 * prisma/schema.prisma.
 */
export const INITIAL_SCHEDULE_STATE: ScheduleState = {
  intervalDays: 0,
  easeFactor: 2.5,
  repetitions: 0,
};

const qualityByRating: Record<ReviewRating, number> = {
  again: 0,
  hard: 3,
  good: 4,
  easy: 5,
};

const minEaseFactor = 1.3;
const millisecondsPerDay = 24 * 60 * 60 * 1000;

/**
 * Failing a card ("again") resets it to a 1-day interval rather than
 * requeuing it later in the same session — this is textbook SM-2, not
 * Anki's separate same-session relearning-steps feature.
 */
export function scheduleNextReview(
  current: ScheduleState,
  rating: ReviewRating,
  now: Date = new Date(),
): ScheduleState & { dueAt: Date } {
  const quality = qualityByRating[rating];
  let { intervalDays, repetitions } = current;

  if (quality < 3) {
    repetitions = 0;
    intervalDays = 1;
  } else {
    if (repetitions === 0) {
      intervalDays = 1;
    } else if (repetitions === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.round(intervalDays * current.easeFactor);
    }

    repetitions += 1;
  }

  const easeFactor = Math.max(
    minEaseFactor,
    current.easeFactor + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)),
  );

  const dueAt = new Date(now.getTime() + intervalDays * millisecondsPerDay);

  return { intervalDays, easeFactor, repetitions, dueAt };
}
