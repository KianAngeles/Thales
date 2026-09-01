import { describe, expect, it } from "vitest";
import {
  getAttemptAnswerMap,
  normalizeStoredAnswers,
  wasAsked,
  wasMissed,
} from "@/src/features/quizzes/domain/answers";

describe("quiz answer normalization", () => {
  it("grades legacy and enriched saved answers identically", () => {
    const answers = getAttemptAnswerMap({
      legacy: 2,
      current: { choice: 1, confidence: "guessed", elapsedMs: 4500 },
      invalid: { choice: "1" },
    });

    expect(answers).toEqual({ legacy: 2, current: 1 });
    expect(wasMissed(answers, { id: "legacy", correctChoice: 2 })).toBe(false);
    expect(wasMissed(answers, { id: "current", correctChoice: 0 })).toBe(true);
    expect(wasAsked(answers, "missing")).toBe(false);
  });

  it("rejects invalid confidence and negative timing without losing the choice", () => {
    expect(
      normalizeStoredAnswers({ q1: { choice: 3, confidence: "certain", elapsedMs: -1 } }),
    ).toEqual({ q1: { choice: 3, confidence: null, elapsedMs: null } });
  });
});
