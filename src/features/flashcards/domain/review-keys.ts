import type { ReviewRating } from "@/src/features/flashcards/domain/spaced-repetition";

export const RATING_ORDER: ReviewRating[] = ["again", "hard", "good", "easy"];

export type ReviewKeyAction =
  | { type: "reveal" }
  | { type: "rate"; rating: ReviewRating }
  | { type: "end" }
  | null;

/**
 * What a key press means during a review: Space (or Enter) reveals the answer,
 * 1 to 4 rate it once it is shown, Esc ends the session.
 *
 * Pure so it can be tested on its own. Where it listens is the session's own
 * business: only key presses inside the review page reach it, never ones
 * typed into the chat helper or anywhere else.
 */
export function reviewKeyAction(
  event: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; targetTag?: string; targetEditable?: boolean },
  revealed: boolean,
): ReviewKeyAction {
  if (event.metaKey || event.ctrlKey || event.altKey) {
    return null;
  }

  if (event.targetEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(event.targetTag ?? "")) {
    return null;
  }

  if (event.key === "Escape") {
    return { type: "end" };
  }

  if (!revealed) {
    // A focused button already activates on Space and Enter.
    if ((event.key === " " || event.key === "Spacebar" || event.key === "Enter") && event.targetTag !== "BUTTON") {
      return { type: "reveal" };
    }

    return null;
  }

  const digit = Number.parseInt(event.key, 10);

  if (Number.isInteger(digit) && digit >= 1 && digit <= RATING_ORDER.length && String(digit) === event.key) {
    return { type: "rate", rating: RATING_ORDER[digit - 1] };
  }

  return null;
}
