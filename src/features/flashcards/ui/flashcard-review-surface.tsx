"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { Kbd } from "@/src/ui/kbd";
import { ProgressBar } from "@/src/ui/usage-meter";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FlipIcon,
  InfoIcon,
  RefreshIcon,
} from "@/src/ui/icons";

// Browsing a deck: turn over the cards in whatever order you like.
//
// The "Got it" / "Need to review" tallies here are for this sitting only, and
// deliberately write nothing. Reading a deck out of order is not a scheduled
// review, and posting it to the SM-2 columns would move intervals that took
// weeks to earn — the same reason the schema keeps those columns untouched
// when a card is edited. Rating that counts lives on /flashcards/review.

type FlashcardReviewSurfaceProps = {
  flashcardSet: {
    id: string;
    title: string;
    /** Null on a deck the student wrote themselves. */
    model: string | null;
    generationCount: number;
    document: {
      id: string;
      title: string;
    } | null;
    cards: Array<{
      id: string;
      prompt: string;
      answer: string;
      position: number;
    }>;
  };
};

/**
 * One of the two session tallies. Rendered from zero rather than appearing on
 * first use: a control strip that changes size mid-session is worse than one
 * that starts empty.
 */
function TallyTile({
  tone,
  count,
  label,
  children,
}: {
  tone: "success" | "warning";
  count: number;
  label: string;
  children: ReactNode;
}) {
  const toneClassName =
    tone === "success"
      ? "border-success/35 bg-success/10 text-success"
      : "border-warning/35 bg-warning/10 text-warning";

  return (
    <div
      className={[
        "flex items-center gap-3 rounded-[18px] border px-4 py-2.5",
        toneClassName,
      ].join(" ")}
    >
      <span
        aria-hidden
        className="flex size-7 shrink-0 items-center justify-center rounded-full border border-current/40 bg-current/10"
      >
        {children}
      </span>
      <span className="leading-tight">
        <span className="block text-lg font-semibold">{count}</span>
        <span className="block text-xs font-medium opacity-80">{label}</span>
      </span>
    </div>
  );
}

export function FlashcardReviewSurface({
  flashcardSet,
}: FlashcardReviewSurfaceProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [knownCount, setKnownCount] = useState(0);
  const [reviewCount, setReviewCount] = useState(0);

  const total = flashcardSet.cards.length;
  // Clamped rather than read directly: a card can be deleted from the deck
  // editor while an index further along is held here.
  const activeCard = flashcardSet.cards[Math.min(activeIndex, total - 1)];

  function moveToCard(nextIndex: number) {
    setActiveIndex(nextIndex);
    setFlipped(false);
  }

  // Space turns the card over, which is the one thing you do constantly here.
  // Guarded the same way the quiz runner guards its loop: a keystroke aimed at
  // a text field — the chat widget's composer, say — is never swallowed.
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

      if (event.key === " " || event.key === "Spacebar") {
        // Space also activates a focused button, which would double-fire.
        if (target?.tagName === "BUTTON") {
          return;
        }

        event.preventDefault();
        setFlipped((value) => !value);
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Reachable now that cards can be deleted one at a time.
  if (!activeCard) {
    return (
      <div className="rounded-[28px] border border-dashed border-border bg-background/70 px-6 py-10 text-center">
        <p className="text-base font-semibold text-foreground">
          This deck has no cards left
        </p>
        <p className="mx-auto mt-3 max-w-md text-sm leading-7 text-muted">
          Add one from the deck editor.
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-5">
      <div className="rounded-[24px] border border-border bg-surface/70 px-5 pb-4 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Badge size="sm">
              {flashcardSet.document ? flashcardSet.document.title : "Your deck"}
            </Badge>
            <p className="mt-2 text-lg font-semibold text-foreground">
              Card {activeIndex + 1} of {total}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <TallyTile tone="success" count={knownCount} label="Got it">
              <CheckIcon className="size-4" />
            </TallyTile>
            <TallyTile tone="warning" count={reviewCount} label="To review">
              <RefreshIcon className="size-4" />
            </TallyTile>
          </div>
        </div>
        <ProgressBar
          percent={((activeIndex + 1) / total) * 100}
          label="Deck progress"
          valueText={`Card ${activeIndex + 1} of ${total}`}
          trackClassName="bg-foreground/8"
          className="mt-4"
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px] xl:items-start">
        <div>
          <div className="flip-scene">
            <button
              type="button"
              onClick={() => setFlipped((value) => !value)}
              aria-pressed={flipped}
              aria-label={flipped ? "Show the question" : "Reveal the answer"}
              className="flip-card relative block h-[440px] w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-flipped={flipped}
            >
              <span
                aria-hidden={flipped}
                className="flip-face absolute inset-0 flex flex-col overflow-hidden rounded-[28px] border border-border bg-surface p-9 shadow-[var(--shadow-soft-strong)]"
              >
                <span
                  aria-hidden
                  className="card-texture pointer-events-none absolute inset-y-0 right-0 w-2/5"
                />
                <span className="relative text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                  Question
                </span>
                <span className="relative flex flex-1 items-center justify-center overflow-auto py-6">
                  {/* Capped at a comfortable measure so a long question centres
                      as a block rather than running the full width of the card. */}
                  <span className="text-wrap-balance mx-auto max-w-2xl text-center font-serif text-2xl leading-relaxed text-foreground sm:text-[32px]">
                    {activeCard.prompt}
                  </span>
                </span>
                <span className="relative flex items-center justify-center gap-2.5 border-t border-border pt-5 text-sm text-muted">
                  <Kbd>Space</Kbd> or click the card to reveal the answer
                </span>
              </span>

              <span
                aria-hidden={!flipped}
                className="flip-face flip-face-back absolute inset-0 flex flex-col overflow-hidden rounded-[28px] border border-primary/30 bg-primary/8 p-9 shadow-[var(--shadow-soft-strong)]"
              >
                <span className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
                  Answer
                </span>
                <span className="flex flex-1 items-center overflow-auto py-6">
                  <span className="text-lg leading-8 text-foreground">
                    {activeCard.answer}
                  </span>
                </span>
                {/* The question stays on screen while the answer is read —
                    otherwise checking your recall means flipping back. */}
                <span className="border-t border-primary/20 pt-5 text-sm text-muted">
                  {activeCard.prompt}
                </span>
              </span>
            </button>
          </div>

          {/* Announced, because the flip itself is a purely visual event. */}
          <p role="status" aria-live="polite" className="sr-only">
            {flipped ? activeCard.answer : ""}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <Button
              variant="secondary"
              size="lg"
              disabled={activeIndex === 0}
              onClick={() => moveToCard(activeIndex - 1)}
            >
              <ChevronLeftIcon className="size-4" />
              Previous
            </Button>
            <Button
              size="lg"
              className="min-w-[220px]"
              onClick={() => setFlipped((value) => !value)}
            >
              <FlipIcon className="size-4" />
              {flipped ? "Show question" : "Reveal answer"}
            </Button>
            <Button
              variant="secondary"
              size="lg"
              disabled={activeIndex === total - 1}
              onClick={() => moveToCard(activeIndex + 1)}
            >
              Next
              <ChevronRightIcon className="size-4" />
            </Button>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setKnownCount((value) => value + 1);
                moveToCard((activeIndex + 1) % total);
              }}
              className="inline-flex h-11 items-center gap-2 rounded-full border border-success/40 bg-success/10 px-6 text-sm font-semibold text-success transition hover:bg-success/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CheckIcon className="size-4" />
              Got it
            </button>
            <button
              type="button"
              onClick={() => {
                setReviewCount((value) => value + 1);
                moveToCard((activeIndex + 1) % total);
              }}
              className="inline-flex h-11 items-center gap-2 rounded-full border border-warning/40 bg-warning/10 px-6 text-sm font-semibold text-warning transition hover:bg-warning/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RefreshIcon className="size-4" />
              Need to review
            </button>
          </div>

          <p className="mx-auto mt-5 flex max-w-lg items-start gap-3 text-xs leading-5 text-muted">
            <InfoIcon className="mt-px size-4 shrink-0" />
            <span>
              These two are a tally for this sitting only — they do not change
              when a card is next scheduled. Rate cards on the review screen for
              that.
            </span>
          </p>
        </div>

        <div className="overflow-hidden rounded-[24px] border border-border bg-surface/70">
          <div className="border-b border-border px-5 py-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Deck overview
            </p>
            <p className="mt-1 text-sm text-muted">
              {total} {total === 1 ? "card" : "cards"} total
            </p>
          </div>
          {/* Capped and scrolled: a thirty-card deck would otherwise run far
              past the card it sits beside. */}
          <ol className="thin-scrollbar max-h-[560px] overflow-y-auto p-2.5">
            {flashcardSet.cards.map((card, index) => {
              const active = index === activeIndex;

              return (
                <li key={card.id}>
                  <button
                    type="button"
                    onClick={() => moveToCard(index)}
                    aria-current={active ? "true" : undefined}
                    className={[
                      "mb-1.5 flex w-full items-center gap-3 rounded-[14px] border px-3 py-2.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active
                        ? "border-primary bg-primary text-on-primary"
                        : "border-border bg-surface text-muted hover:border-primary/30 hover:text-foreground",
                    ].join(" ")}
                  >
                    <span
                      aria-hidden
                      className={[
                        "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                        active
                          ? "bg-on-primary/20 text-on-primary"
                          : "border border-border bg-background/60",
                      ].join(" ")}
                    >
                      {index + 1}
                    </span>
                    <span className="line-clamp-2 text-sm leading-5">
                      {card.prompt}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </div>
  );
}
