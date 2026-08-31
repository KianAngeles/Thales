"use client";

import Link from "next/link";
import { useState } from "react";
import { submitFlashcardReviewAction } from "@/src/features/flashcards/actions/flashcards";
import type { ReviewRating } from "@/src/features/flashcards/domain/spaced-repetition";
import type { DueFlashcard } from "@/src/features/flashcards/server/flashcards";

const ratingButtons: Array<{
  id: ReviewRating;
  label: string;
  className: string;
}> = [
  {
    id: "again",
    label: "Again",
    className: "border-error/30 bg-error/10 text-error hover:bg-error/20",
  },
  {
    id: "hard",
    label: "Hard",
    className: "border-warning/30 bg-warning/10 text-warning hover:bg-warning/20",
  },
  {
    id: "good",
    label: "Good",
    className: "border-primary/30 bg-primary/10 text-primary hover:bg-primary/20",
  },
  {
    id: "easy",
    label: "Easy",
    className: "border-success/30 bg-success/10 text-success hover:bg-success/20",
  },
];

export function FlashcardReviewSession({
  cards: initialCards,
}: {
  cards: DueFlashcard[];
}) {
  const [queue, setQueue] = useState(initialCards);
  const [revealed, setRevealed] = useState(false);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const activeCard = queue[0];

  function handleRate(rating: ReviewRating) {
    if (!activeCard || submitting) {
      return;
    }

    setSubmitting(true);
    // Optimistic: the card leaves the queue immediately rather than waiting
    // on the round trip, so rating a deck of cards feels instant.
    const cardId = activeCard.id;
    setQueue((current) => current.filter((card) => card.id !== cardId));
    setReviewedCount((count) => count + 1);
    setRevealed(false);

    submitFlashcardReviewAction(cardId, rating)
      .catch(() => {
        // The card already left the local queue; a failed write here just
        // means it'll come back due on the next real page load instead of
        // interrupting the session.
      })
      .finally(() => setSubmitting(false));
  }

  if (!activeCard) {
    return (
      <div className="rounded-[28px] border border-success/15 bg-success/10 p-8 text-center">
        <p className="font-serif text-3xl text-foreground">Session complete</p>
        <p className="mt-3 text-sm leading-7 text-muted">
          {reviewedCount} card{reviewedCount === 1 ? "" : "s"} reviewed.
        </p>
        <Link
          href="/flashcards"
          className="mt-6 inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
        >
          Back to flashcards
        </Link>
      </div>
    );
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
        <span>
          From{" "}
          <Link
            href={`/documents/${activeCard.flashcardSet.document.id}`}
            className="font-semibold text-primary"
          >
            {activeCard.flashcardSet.document.title}
          </Link>
        </span>
        <span>{queue.length} left in this session</span>
      </div>

      <div className="rounded-[28px] border border-border bg-background/70 p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
          Prompt
        </p>
        <p className="mt-4 text-2xl leading-9 text-foreground">
          {activeCard.prompt}
        </p>

        <div className="mt-6 rounded-[24px] border border-dashed border-border bg-surface/80 px-5 py-5">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Answer
          </p>
          <p className="mt-4 text-base leading-8 text-foreground">
            {revealed ? activeCard.answer : "Reveal the answer when you're ready to check recall."}
          </p>
        </div>

        {revealed ? (
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {ratingButtons.map((button) => (
              <button
                key={button.id}
                type="button"
                disabled={submitting}
                onClick={() => handleRate(button.id)}
                className={[
                  "rounded-full border px-4 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-55",
                  button.className,
                ].join(" ")}
              >
                {button.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="mt-6">
            <button
              type="button"
              onClick={() => setRevealed(true)}
              className="inline-flex h-12 items-center justify-center rounded-full border border-primary bg-primary px-6 text-sm font-semibold text-white hover:bg-primary-strong"
            >
              Reveal answer
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
