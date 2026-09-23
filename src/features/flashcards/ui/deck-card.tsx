"use client";

import { Badge } from "@/src/ui/badge";
import { buttonVariants } from "@/src/ui/button";
import { PencilIcon } from "@/src/ui/icons";
import { formatDisplayDate } from "@/src/ui/format/dates";
import { summarizeDeck } from "@/src/features/flashcards/domain/maturity";
import { getFlashcardDeckSource } from "@/src/features/flashcards/domain/source";
import type { FlashcardSetSnapshot } from "@/src/features/flashcards/domain/types";

const iconButtonClassName =
  "inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-muted transition hover:border-primary/25 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type DeckCardProps = {
  deck: FlashcardSetSnapshot;
  onStudy: () => void;
  onEdit: () => void;
};

export function DeckCard({ deck, onStudy, onEdit }: DeckCardProps) {
  const summary = summarizeDeck(deck.cards);
  const source = getFlashcardDeckSource(deck);

  return (
    <article className="lift-card flex flex-col overflow-hidden rounded-[28px] border border-border bg-surface shadow-[var(--shadow-soft)]">
      <div className="flex items-center justify-between gap-3 px-6 pt-5">
        <span className="truncate text-xs font-semibold uppercase tracking-[0.14em] text-muted">
          {source ? source.title : "Made by you"}
        </span>
        <Badge size="sm" tone={summary.due > 0 ? "primary" : "neutral"}>
          {summary.due > 0 ? `${summary.due} due` : "Nothing due"}
        </Badge>
      </div>

      <div className="flex flex-1 flex-col gap-2 px-6 pt-3">
        <h3 className="text-wrap-balance text-xl leading-tight text-foreground">
          {deck.title}
        </h3>
        <p className="text-sm leading-6 text-muted">
          {summary.total} {summary.total === 1 ? "card" : "cards"} in this deck.
        </p>
      </div>

      <div className="px-6 pt-5">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-xs font-semibold text-muted">Mastery</span>
          <span className="text-xs font-semibold text-foreground">
            {summary.mastered} / {summary.total}
          </span>
        </div>
        {/* Two tones in one track: what has stuck, and what is on its way.
            The remainder is cards never seen, which is neither. */}
        <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-foreground/8">
          <div
            className="h-full bg-success"
            style={{ width: `${summary.masteredPercent}%` }}
          />
          <div
            className="h-full bg-primary/55"
            style={{ width: `${summary.learningPercent}%` }}
          />
        </div>
        <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-[3px] bg-success" />
            {summary.mastered} mastered
          </li>
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-[3px] bg-primary/55" />
            {summary.learning} learning
          </li>
          {summary.new > 0 ? (
            <li className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-[3px] bg-foreground/15" />
              {summary.new} new
            </li>
          ) : null}
        </ul>
      </div>

      <div className="mt-5 flex flex-wrap gap-x-4 gap-y-1 border-t border-border bg-background/50 px-6 py-3 text-xs uppercase tracking-[0.1em] text-muted">
        <span>Updated {formatDisplayDate(deck.updatedAt)}</span>
        {/* A hand-written deck has been through no generation runs and no
            model wrote it, so both chips would render as blanks. */}
        {deck.model ? (
          <>
            <span>
              {deck.generationCount}{" "}
              {deck.generationCount === 1 ? "run" : "runs"}
            </span>
            <span>{deck.model}</span>
          </>
        ) : null}
      </div>

      <div className="flex items-center gap-2 border-t border-border px-6 py-4">
        <button
          type="button"
          onClick={onStudy}
          className={buttonVariants({ size: "sm", className: "flex-1" })}
        >
          Study deck
        </button>
        <button
          type="button"
          onClick={onEdit}
          title="Edit deck"
          aria-label={`Edit ${deck.title}`}
          className={iconButtonClassName}
        >
          <PencilIcon className="size-4" />
        </button>
      </div>
    </article>
  );
}
