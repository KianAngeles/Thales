"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/src/ui/button";
import { EmptyState } from "@/src/ui/empty-state";
import { Kbd } from "@/src/ui/kbd";

// Browsing a deck: turn the cards over in whatever order you like.
//
// The "Got it" / "Again" tallies are for this sitting only and write nothing.
// Reading a deck out of order is not a scheduled review, and posting it to
// the SM-2 columns would move intervals that took weeks to earn — the same
// reason the schema keeps those columns untouched when a card is edited.
// Rating that counts happens in Today's review.

type DeckBrowserProps = {
  cards: Array<{ id: string; prompt: string; answer: string }>;
};

/**
 * One card at a time with the answer under a rule once shown, and the whole
 * deck listed beside it.
 *
 * Keys are read by this element, not the window: Space shows or hides the
 * answer and the arrow keys move, while focus is anywhere inside the deck.
 * A key typed into the chat helper or a field elsewhere never reaches it.
 */
export function DeckBrowser({ cards }: DeckBrowserProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [gotIt, setGotIt] = useState(0);
  const [again, setAgain] = useState(0);

  const total = cards.length;
  // Clamped rather than read directly: a card can be deleted in the editor
  // while an index further along is held here.
  const index = Math.min(activeIndex, total - 1);
  const card = cards[index];

  // The deck is what this page is for, so it takes focus when it opens and
  // the keys work without a click first.
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  function moveTo(next: number) {
    setActiveIndex(Math.max(0, Math.min(total - 1, next)));
    setRevealed(false);
  }

  function tally(kind: "got" | "again") {
    if (kind === "got") {
      setGotIt((value) => value + 1);
    } else {
      setAgain((value) => value + 1);
    }

    moveTo((index + 1) % total);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }

    const target = event.target as HTMLElement;

    if (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) {
      return;
    }

    if (event.key === " " || event.key === "Spacebar") {
      // A focused button already activates on Space.
      if (target.tagName === "BUTTON") {
        return;
      }

      event.preventDefault();
      setRevealed((value) => !value);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      moveTo(index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveTo(index - 1);
    }
  }

  if (!card) {
    return <EmptyState title="This deck has no cards left" description="Add one from the deck editor." />;
  }

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="region"
      aria-label="Deck cards"
      onKeyDown={onKeyDown}
      className="grid gap-5 focus:outline-none lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start"
    >
      <div className="flex min-w-0 flex-col items-center gap-4">
        <article
          aria-label={`Card ${index + 1} of ${total}`}
          className="flex min-h-[300px] w-full max-w-[680px] flex-col gap-5 rounded-card border border-border-strong bg-surface px-6 py-6 sm:min-h-[340px] sm:px-9 sm:pt-7 sm:pb-8"
        >
          <div className="flex items-center gap-2">
            <span className="font-mono text-label text-faint">
              Card {index + 1} of {total}
            </span>
            <span className="ml-auto text-label text-faint">Not scheduled</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-label text-faint">Question</span>
            <p className="text-[20px] leading-snug font-medium tracking-[-0.015em] sm:text-[24px]">{card.prompt}</p>
          </div>
          {revealed ? (
            <div className="flex flex-col gap-2 border-t border-border-strong pt-[18px]">
              <span className="text-label text-faint">Answer</span>
              <p className="text-[16px] leading-relaxed text-body">{card.answer}</p>
            </div>
          ) : (
            <p className="mt-auto border-t border-dashed border-border-strong pt-4 text-meta text-faint">
              Say the answer out loud or in your head, then show it.
            </p>
          )}
        </article>
        {/* The reveal is a visual change, so it is announced. */}
        <p role="status" aria-live="polite" className="sr-only">
          {revealed ? card.answer : ""}
        </p>

        <div className="flex w-full max-w-[680px] items-center justify-between gap-2">
          <Button variant="secondary" disabled={index === 0} onClick={() => moveTo(index - 1)}>
            Previous
          </Button>
          <Button size="lg" className="min-w-[160px] sm:min-w-[200px]" onClick={() => setRevealed((value) => !value)}>
            {revealed ? "Hide answer" : "Show answer"}
          </Button>
          <Button variant="secondary" disabled={index === total - 1} onClick={() => moveTo(index + 1)}>
            Next
          </Button>
        </div>

        <div className="flex w-full max-w-[680px] flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center">
          <div role="group" aria-label="Tally for this sitting" className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => tally("got")}>
              Got it <span className="font-mono text-faint">{gotIt}</span>
            </Button>
            <Button size="sm" variant="secondary" onClick={() => tally("again")}>
              Again <span className="font-mono text-faint">{again}</span>
            </Button>
          </div>
          <p className="text-meta text-faint sm:ml-auto sm:max-w-[300px] sm:text-right">
            A tally for this sitting only. Today&apos;s review is what schedules cards.
          </p>
        </div>

        <p className="hidden gap-4 text-label text-faint sm:flex">
          <span className="flex items-center gap-1.5">
            <Kbd>Space</Kbd> show answer
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>← →</Kbd> previous, next
          </span>
        </p>
      </div>

      <section aria-labelledby="deck-cards" className="overflow-hidden rounded-panel border border-border">
        <div className="flex items-baseline justify-between bg-surface px-4 py-3">
          <h2 id="deck-cards" className="text-meta font-medium text-faint">
            Cards
          </h2>
          <span className="font-mono text-meta text-faint">{total}</span>
        </div>
        {/* Capped and scrolled: a thirty-card deck would otherwise run far
            past the card it sits beside. */}
        <ol className="thin-scrollbar max-h-[520px] overflow-y-auto border-t border-border p-1.5">
          {cards.map((entry, entryIndex) => {
            const current = entryIndex === index;

            return (
              <li key={entry.id}>
                <button
                  type="button"
                  onClick={() => moveTo(entryIndex)}
                  aria-current={current ? "true" : undefined}
                  className={[
                    "flex w-full items-start gap-2.5 rounded-row px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    current ? "bg-active text-foreground" : "text-muted hover:bg-surface hover:text-foreground",
                  ].join(" ")}
                >
                  <span aria-hidden="true" className="w-5 shrink-0 pt-px text-right font-mono text-label text-faint">
                    {entryIndex + 1}
                  </span>
                  <span className="line-clamp-2">{entry.prompt}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
