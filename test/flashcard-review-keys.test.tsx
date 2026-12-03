// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reviewKeyAction } from "@/src/features/flashcards/domain/review-keys";
import type { DueFlashcard } from "@/src/features/flashcards/domain/types";

const push = vi.fn();
const submit = vi.fn((cardId: string, rating: string) => {
  void cardId;
  void rating;
  return Promise.resolve();
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/src/features/flashcards/actions/flashcards", () => ({
  submitFlashcardReviewAction: (cardId: string, rating: string) => submit(cardId, rating),
}));

const { FlashcardReviewSession } = await import("@/src/features/flashcards/ui/flashcard-review-session");

function card(id: string, prompt: string, answer: string) {
  return {
    id,
    prompt,
    answer,
    flashcardSetId: "deck-1",
    flashcardSet: { title: "Cell biology", model: null, document: null },
    intervalDays: 0,
    easeFactor: 2.5,
    repetitions: 0,
    lastReviewedAt: null,
  } as unknown as DueFlashcard;
}

const cards = [card("c1", "What is a ribosome?", "Where proteins are made"), card("c2", "What is a nucleus?", "Where DNA is kept")];

describe("what a key means during a review", () => {
  it("reveals on Space or Enter, rates 1 to 4 once revealed, ends on Esc", () => {
    expect(reviewKeyAction({ key: " " }, false)).toEqual({ type: "reveal" });
    expect(reviewKeyAction({ key: "Enter" }, false)).toEqual({ type: "reveal" });
    expect(reviewKeyAction({ key: "1" }, true)).toEqual({ type: "rate", rating: "again" });
    expect(reviewKeyAction({ key: "2" }, true)).toEqual({ type: "rate", rating: "hard" });
    expect(reviewKeyAction({ key: "3" }, true)).toEqual({ type: "rate", rating: "good" });
    expect(reviewKeyAction({ key: "4" }, true)).toEqual({ type: "rate", rating: "easy" });
    expect(reviewKeyAction({ key: "Escape" }, false)).toEqual({ type: "end" });
  });

  it("does not rate before the answer is shown, or with a key outside 1 to 4", () => {
    expect(reviewKeyAction({ key: "3" }, false)).toBeNull();
    expect(reviewKeyAction({ key: "5" }, true)).toBeNull();
    expect(reviewKeyAction({ key: "0" }, true)).toBeNull();
  });

  it("leaves typing, shortcuts with modifiers and focused buttons alone", () => {
    expect(reviewKeyAction({ key: " ", targetTag: "INPUT" }, false)).toBeNull();
    expect(reviewKeyAction({ key: "3", targetTag: "TEXTAREA" }, true)).toBeNull();
    expect(reviewKeyAction({ key: "3", targetEditable: true }, true)).toBeNull();
    expect(reviewKeyAction({ key: "1", metaKey: true }, true)).toBeNull();
    expect(reviewKeyAction({ key: "1", ctrlKey: true }, true)).toBeNull();
    // A focused button activates on Space by itself; a reveal on top would double-fire.
    expect(reviewKeyAction({ key: " ", targetTag: "BUTTON" }, false)).toBeNull();
  });
});

describe("the review keyboard is scoped to the review", () => {
  beforeEach(() => {
    push.mockClear();
    submit.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  function renderSession() {
    render(
      <>
        <label>
          Ask the chat helper
          <input />
        </label>
        <FlashcardReviewSession cards={cards} />
      </>,
    );

    return screen.getByRole("region", { name: "Flashcard review" });
  }

  it("takes focus when it opens, so the keys work without a click", () => {
    const region = renderSession();

    expect(document.activeElement).toBe(region);
  });

  it("ignores keys pressed outside the review", () => {
    renderSession();
    const outside = screen.getByLabelText("Ask the chat helper");

    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyDown(document.body, { key: " " });
    fireEvent.keyDown(outside, { key: " " });
    fireEvent.keyDown(outside, { key: "Escape" });

    expect(screen.queryByText("Where proteins are made")).toBeNull();
    expect(screen.getByRole("button", { name: "Show answer" })).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });

  it("does not rate a revealed card from a key outside the review", () => {
    const region = renderSession();
    fireEvent.keyDown(region, { key: " " });
    expect(screen.getByText("Where proteins are made")).toBeTruthy();

    fireEvent.keyDown(window, { key: "3" });
    fireEvent.keyDown(screen.getByLabelText("Ask the chat helper"), { key: "3" });

    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByText("What is a ribosome?")).toBeTruthy();
  });

  it("reveals, rates and ends from keys inside the review", () => {
    const region = renderSession();

    fireEvent.keyDown(region, { key: " " });
    expect(screen.getByText("Where proteins are made")).toBeTruthy();

    fireEvent.keyDown(region, { key: "3" });
    expect(submit).toHaveBeenCalledWith("c1", "good");
    expect(screen.getByText("What is a nucleus?")).toBeTruthy();

    fireEvent.keyDown(region, { key: "Escape" });
    expect(push).toHaveBeenCalledWith("/study");
  });
});
