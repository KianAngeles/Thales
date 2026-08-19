"use client";

import { useState } from "react";
import { Button } from "@/app/_components/ui/button";

type FlashcardReviewSurfaceProps = {
  flashcardSet: {
    id: string;
    title: string;
    model: string;
    generationCount: number;
    document: {
      id: string;
      title: string;
    };
    cards: Array<{
      id: string;
      prompt: string;
      answer: string;
      position: number;
    }>;
  };
};

export function FlashcardReviewSurface({
  flashcardSet,
}: FlashcardReviewSurfaceProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  // Clamped rather than read directly: a card can be deleted from the deck
  // editor while an index further along is held here.
  const activeCard =
    flashcardSet.cards[Math.min(activeIndex, flashcardSet.cards.length - 1)];

  function moveToCard(nextIndex: number) {
    setActiveIndex(nextIndex);
    setRevealed(false);
  }

  // Reachable now that cards can be deleted one at a time.
  if (!activeCard) {
    return (
      <div className="rounded-[28px] border border-dashed border-border bg-background/70 px-6 py-10 text-center">
        <p className="text-base font-semibold text-foreground">
          This deck has no cards left
        </p>
        <p className="mx-auto mt-3 max-w-md text-sm leading-7 text-muted">
          Add one from the deck editor, or regenerate the deck from its
          document.
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-3 text-xs uppercase tracking-[0.14em] text-muted">
          <span>{flashcardSet.cards.length} cards</span>
          <span>Runs {flashcardSet.generationCount}</span>
          <span>Model {flashcardSet.model}</span>
        </div>
        <div className="text-sm text-muted">
          Card {activeIndex + 1} of {flashcardSet.cards.length}
        </div>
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

        <div className="mt-6 flex flex-wrap gap-3">
          <Button
            variant="secondary"
            disabled={activeIndex === 0}
            onClick={() => moveToCard(activeIndex - 1)}
          >
            Previous
          </Button>
          <Button variant="primary" onClick={() => setRevealed((value) => !value)}>
            {revealed ? "Hide answer" : "Reveal answer"}
          </Button>
          <Button
            variant="secondary"
            disabled={activeIndex === flashcardSet.cards.length - 1}
            onClick={() => moveToCard(activeIndex + 1)}
          >
            Next
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {flashcardSet.cards.map((card, index) => {
          const active = index === activeIndex;

          return (
            <button
              key={card.id}
              type="button"
              onClick={() => moveToCard(index)}
              className={[
                "rounded-2xl border px-4 py-3 text-left text-sm",
                active
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border bg-background/70 text-muted hover:border-primary/25 hover:text-foreground",
              ].join(" ")}
            >
              <p className="text-xs font-semibold uppercase tracking-[0.16em]">
                Card {index + 1}
              </p>
              <p className="mt-2 line-clamp-2 leading-6">{card.prompt}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
