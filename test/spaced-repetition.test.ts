import { describe, expect, it } from "vitest";
import {
  INITIAL_SCHEDULE_STATE,
  scheduleNextReview,
} from "@/src/features/flashcards/domain/spaced-repetition";

const now = new Date("2026-03-08T10:00:00.000Z");

describe("spaced repetition", () => {
  it("advances the first two successful reviews to one and six days", () => {
    const first = scheduleNextReview(INITIAL_SCHEDULE_STATE, "good", now);
    const second = scheduleNextReview(first, "good", now);

    expect(first).toMatchObject({ intervalDays: 1, repetitions: 1 });
    expect(first.dueAt.toISOString()).toBe("2026-03-09T10:00:00.000Z");
    expect(second).toMatchObject({ intervalDays: 6, repetitions: 2 });
  });

  it("resets a failed mature card without dropping ease below the floor", () => {
    const failed = scheduleNextReview(
      { intervalDays: 40, repetitions: 8, easeFactor: 1.3 },
      "again",
      now,
    );

    expect(failed).toMatchObject({ intervalDays: 1, repetitions: 0, easeFactor: 1.3 });
  });
});
