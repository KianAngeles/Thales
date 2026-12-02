"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button, buttonVariants } from "@/src/ui/button";
import { Kbd } from "@/src/ui/kbd";
import { ProgressBar } from "@/src/ui/usage-meter";
import { CheckIcon, EyeIcon } from "@/src/ui/icons";
import { submitFlashcardReviewAction } from "@/src/features/flashcards/actions/flashcards";
import {
  scheduleNextReview,
  type ReviewRating,
} from "@/src/features/flashcards/domain/spaced-repetition";
import type { DueFlashcard } from "@/src/features/flashcards/domain/types";

const ratingButtons: Array<{
  id: ReviewRating;
  label: string;
  key: string;
  className: string;
}> = [
  {
    id: "again",
    label: "Again",
    key: "1",
    className: "border-error/40 bg-error/10 text-error hover:bg-error/20",
  },
  {
    id: "hard",
    label: "Hard",
    key: "2",
    // Hard is still a pass; only Again (a miss) carries the warning colour.
    className: "border-border-strong bg-surface text-foreground hover:bg-surface-2",
  },
  {
    id: "good",
    label: "Good",
    key: "3",
    className: "border-primary/40 bg-primary/10 text-primary hover:bg-primary/20",
  },
  {
    id: "easy",
    label: "Easy",
    key: "4",
    className: "border-success/40 bg-success/10 text-success hover:bg-success/20",
  },
];

/** "1 day", "6 days", "2 months" — how far out a rating would push this card. */
function describeInterval(days: number) {
  if (days <= 0) {
    return "today";
  }

  if (days === 1) {
    return "1 day";
  }

  if (days < 30) {
    return `${days} days`;
  }

  const months = Math.round(days / 30);

  return months === 1 ? "1 month" : `${months} months`;
}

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

  // Reveal and rate without reaching for the mouse — the quiz runner has had
  // this since it was written, and a review session is the surface that
  // repeats the same two keystrokes most. Guarded the same way: a keystroke
  // meant for a text field is never swallowed.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      const target = event.target as HTMLElement | null;

      if (
        target?.isContentEditable ||
        (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return;
      }

      if (!revealed) {
        if (event.key === " " || event.key === "Spacebar" || event.key === "Enter") {
          // A focused button already activates on both keys.
          if (target?.tagName === "BUTTON") {
            return;
          }

          event.preventDefault();
          setRevealed(true);
        }

        return;
      }

      const digit = Number.parseInt(event.key, 10);

      if (Number.isInteger(digit) && digit >= 1 && digit <= ratingButtons.length) {
        event.preventDefault();
        handleRate(ratingButtons[digit - 1].id);
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  if (!activeCard) {
    return (
      <div className="mx-auto max-w-lg rounded-[28px] border border-success/25 bg-success/10 p-10 text-center">
        <span
          aria-hidden
          className="mx-auto mb-5 flex size-13 items-center justify-center rounded-full bg-success/20 text-success"
        >
          <CheckIcon className="size-7" />
        </span>
        <p className="font-serif text-3xl text-foreground">Session complete</p>
        <p className="mx-auto mt-3 max-w-sm text-sm leading-7 text-muted">
          {reviewedCount} card{reviewedCount === 1 ? "" : "s"} reviewed. Nothing
          else is due right now — the next batch unlocks as intervals elapse.
        </p>
        <div className="mt-6 flex justify-center">
          <Link href="/study" className={buttonVariants()}>
            Back to flashcards
          </Link>
        </div>
      </div>
    );
  }

  const total = reviewedCount + queue.length;
  // The card's current schedule, which is what each rating acts on.
  const current = {
    intervalDays: activeCard.intervalDays,
    easeFactor: activeCard.easeFactor,
    repetitions: activeCard.repetitions,
  };

  return (
    <div className="grid gap-6">
      <div className="rounded-[24px] border border-border bg-surface/70 px-5 pb-3 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <span className="text-muted">
            From{" "}
            {activeCard.flashcardSet.document ? (
              <Link
                href={`/documents/${activeCard.flashcardSet.document.id}`}
                className="font-semibold text-primary hover:underline"
              >
                {activeCard.flashcardSet.document.title}
              </Link>
            ) : (
              // A hand-written deck has nowhere to link to, so its own name is
              // what places the card.
              <span className="font-semibold text-foreground">
                {activeCard.flashcardSet.title}
              </span>
            )}
          </span>
          <span className="flex flex-wrap items-center gap-3 text-muted">
            <span>{reviewedCount} reviewed</span>
            <span aria-hidden className="h-4 w-px bg-border" />
            <span>{queue.length} left in this session</span>
          </span>
        </div>
        <ProgressBar
          percent={total === 0 ? 0 : (reviewedCount / total) * 100}
          label="Review progress"
          valueText={`${reviewedCount} of ${total} reviewed`}
          trackClassName="bg-foreground/8"
          className="mt-3.5"
        />
      </div>

      <div className="mx-auto grid w-full max-w-[760px] gap-5">
        <div className="rounded-[28px] border border-border bg-surface p-9 shadow-[var(--shadow-soft-strong)]">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Prompt
          </p>
          <p className="mt-3.5 text-wrap-balance font-serif text-2xl leading-relaxed text-foreground sm:text-[29px]">
            {activeCard.prompt}
          </p>

          <div className="mt-7 flex min-h-[118px] flex-col justify-center rounded-[18px] border border-dashed border-border bg-background/60 px-6 py-6">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Answer
            </p>
            <p
              role="status"
              aria-live="polite"
              className={[
                "mt-3 text-[17px] leading-8",
                revealed ? "text-foreground" : "text-muted",
              ].join(" ")}
            >
              {revealed
                ? activeCard.answer
                : "Reveal the answer when you're ready to check recall."}
            </p>
          </div>

          {revealed ? (
            <div className="mt-6">
              <p className="text-sm font-semibold text-muted">
                How well did you recall it?
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {ratingButtons.map((button) => {
                  // Computed from the same function the server writes with, so
                  // the promise on the button is the schedule it produces.
                  const next = scheduleNextReview(current, button.id);

                  return (
                    <button
                      key={button.id}
                      type="button"
                      disabled={submitting}
                      onClick={() => handleRate(button.id)}
                      className={[
                        "rounded-[14px] border px-4 py-3 text-left transition disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        button.className,
                      ].join(" ")}
                    >
                      <span className="flex items-center gap-2 text-[15px] font-semibold">
                        <Kbd aria-hidden className="h-5 min-w-5">
                          {button.key}
                        </Kbd>
                        {button.label}
                      </span>
                      <span className="mt-1.5 block text-xs opacity-80">
                        {describeInterval(next.intervalDays)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="mt-6 flex flex-wrap items-center gap-4">
              <Button size="lg" onClick={() => setRevealed(true)}>
                <EyeIcon className="size-4" />
                Reveal answer
              </Button>
              <p className="flex items-center gap-2 text-xs text-muted">
                <Kbd>Space</Kbd> to reveal
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-[18px] border border-border bg-surface/65 px-5 py-4 text-sm text-muted">
          <span>
            Interval now:{" "}
            <strong className="font-semibold text-foreground">
              {describeInterval(activeCard.intervalDays)}
            </strong>
          </span>
          <span>
            Reviews:{" "}
            <strong className="font-semibold text-foreground">
              {activeCard.repetitions}
            </strong>
          </span>
          <span>
            Ease:{" "}
            <strong className="font-semibold text-foreground">
              {activeCard.easeFactor.toFixed(2)}
            </strong>
          </span>
          <span className="ml-auto text-xs">
            Rating a card sends it back to the schedule immediately
          </span>
        </div>
      </div>
    </div>
  );
}
