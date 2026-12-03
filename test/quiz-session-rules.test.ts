import { describe, expect, it } from "vitest";
import {
  canSubmitAll,
  countAnswered,
  layoutFromMode,
  modeFromLayout,
  QUIZ_LAYOUT_LABELS,
  scoreChange,
} from "@/src/features/quizzes/domain/session";
import { optionsFromDefaults } from "@/src/features/quizzes/ui/quiz-mode-chooser";

describe("the Settings quiz mode and the quiz layout", () => {
  it("maps standard to All questions and flashcard to One at a time", () => {
    expect(layoutFromMode("standard")).toBe("all");
    expect(layoutFromMode("flashcard")).toBe("one");
    expect(QUIZ_LAYOUT_LABELS[layoutFromMode("standard")]).toBe("All questions");
    expect(QUIZ_LAYOUT_LABELS[layoutFromMode("flashcard")]).toBe("One at a time");
  });

  it("maps back to the stored values unchanged, so nobody's setting moves", () => {
    expect(modeFromLayout(layoutFromMode("standard"))).toBe("standard");
    expect(modeFromLayout(layoutFromMode("flashcard"))).toBe("flashcard");
  });

  it("seeds a run from Settings: layout, reveal, shuffle and length", () => {
    expect(
      optionsFromDefaults({ mode: "standard", length: "10", shuffle: true, revealAnswers: false }, 20),
    ).toEqual({ layout: "all", showCorrectAnswer: false, shuffle: true, questionCount: 10 });

    expect(
      optionsFromDefaults({ mode: "flashcard", length: "all", shuffle: false, revealAnswers: true }, 12),
    ).toEqual({ layout: "one", showCorrectAnswer: true, shuffle: false, questionCount: 12 });
  });

  it("never asks for more questions than the quiz has", () => {
    expect(optionsFromDefaults({ mode: "standard", length: "20", shuffle: false, revealAnswers: false }, 6).questionCount).toBe(6);
  });
});

describe("submitting the All questions page", () => {
  const ids = ["q1", "q2", "q3"];

  it("is off until every question has an answer", () => {
    expect(canSubmitAll(ids, {})).toBe(false);
    expect(canSubmitAll(ids, { q1: 0, q2: 1 })).toBe(false);
    expect(canSubmitAll(ids, { q1: 0, q2: 1, q3: 2 })).toBe(true);
  });

  it("counts choice 0 as an answer", () => {
    expect(countAnswered(ids, { q1: 0 })).toBe(1);
    expect(canSubmitAll(ids, { q1: 0, q2: 0, q3: 0 })).toBe(true);
  });

  it("ignores answers to questions not on the page", () => {
    expect(countAnswered(ids, { q1: 0, other: 1 })).toBe(1);
    expect(canSubmitAll(ids, { q1: 0, q2: 1, other: 2 })).toBe(false);
  });

  it("cannot submit an empty page", () => {
    expect(canSubmitAll([], {})).toBe(false);
  });
});

describe("the score change on the results screen", () => {
  // Newest first, as the server returns them.
  const attempts = [
    { id: "c", correctAnswers: 8, totalQuestions: 10 },
    { id: "empty", correctAnswers: 0, totalQuestions: 0 },
    { id: "b", correctAnswers: 16, totalQuestions: 25 },
    { id: "a", correctAnswers: 1, totalQuestions: 2 },
  ];

  it("compares with the scored attempt just before, skipping empty ones", () => {
    expect(scoreChange(attempts, "c")).toEqual({ current: 80, previous: 64 });
    expect(scoreChange(attempts, "b")).toEqual({ current: 64, previous: 50 });
  });

  it("has nothing to compare the first attempt with", () => {
    expect(scoreChange(attempts, "a")).toEqual({ current: 50, previous: null });
  });

  it("is null for an attempt that is not in the list", () => {
    expect(scoreChange(attempts, "missing")).toBeNull();
  });
});
