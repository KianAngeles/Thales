"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { PageIntro } from "@/src/ui/app/page-intro";
import { Segmented } from "@/src/ui/segmented";
import { StatStrip } from "@/src/ui/stat-strip";
import { buttonVariants } from "@/src/ui/button";
import { RefreshIcon, SearchIcon } from "@/src/ui/icons";
import { DeckCard } from "@/src/features/flashcards/ui/deck-card";
import { summarizeDeck, summarizeDecks } from "@/src/features/flashcards/domain/maturity";
import type { FlashcardSetSnapshot } from "@/src/features/flashcards/domain/types";

type DeckFilter = "all" | "due" | "in-progress" | "mastered";

const filterOptions: Array<{ value: DeckFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "due", label: "Due" },
  { value: "in-progress", label: "In progress" },
  { value: "mastered", label: "Mastered" },
];

type DeckLibraryProps = {
  decks: FlashcardSetSnapshot[];
  /**
   * The queued count, which respects the daily caps — not a bare count of due
   * rows. The button opens that queue, so it has to promise what it opens.
   */
  dueCount: number;
  currentStreak: number | null;
  onStudyDeck: (deckId: string) => void;
  onEditDeck: (deckId: string) => void;
};

export function DeckLibrary({
  decks,
  dueCount,
  currentStreak,
  onStudyDeck,
  onEditDeck,
}: DeckLibraryProps) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<DeckFilter>("all");

  const totals = useMemo(() => summarizeDecks(decks), [decks]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();

    return decks.filter((deck) => {
      const summary = summarizeDeck(deck.cards);

      if (filter === "due" && summary.due === 0) {
        return false;
      }

      // "Mastered" is a whole deck that has stuck, which is stricter than a
      // deck that merely has some mastered cards in it.
      if (filter === "mastered" && summary.mastered < summary.total) {
        return false;
      }

      if (
        filter === "in-progress" &&
        (summary.mastered === summary.total || summary.total === 0)
      ) {
        return false;
      }

      return (
        query === "" ||
        deck.title.toLowerCase().includes(query) ||
        deck.document.title.toLowerCase().includes(query)
      );
    });
  }, [decks, search, filter]);

  return (
    <div className="space-y-6">
      <PageIntro
        eyebrow="Flashcards"
        title="Recall, one card at a time."
        description="Each deck stays attached to the document that generated it, and every card is scheduled on its own."
        actions={
          dueCount > 0 ? (
            <Link href="/flashcards/review" className={buttonVariants()}>
              <RefreshIcon className="size-4" />
              Review {dueCount} due {dueCount === 1 ? "card" : "cards"}
            </Link>
          ) : (
            <Link
              href="/documents"
              className={buttonVariants({ variant: "secondary" })}
            >
              Generate a deck
            </Link>
          )
        }
      />

      <StatStrip
        stats={[
          { label: "Due today", tone: "primary", value: dueCount },
          { label: "Cards total", value: totals.total },
          { label: "Mastered", value: totals.mastered },
          {
            label: "Streak",
            value:
              currentStreak === null
                ? "—"
                : `${currentStreak} ${currentStreak === 1 ? "day" : "days"}`,
          },
        ]}
      />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex h-11 min-w-[260px] items-center gap-2.5 rounded-full border border-border bg-surface px-4 text-muted focus-within:border-primary focus-within:ring-4 focus-within:ring-ring">
            <SearchIcon className="size-4 shrink-0" />
            <span className="sr-only">Search decks</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search decks"
              className="w-full border-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted/80"
            />
          </label>
          <Segmented
            label="Filter decks"
            options={filterOptions}
            value={filter}
            onChange={setFilter}
          />
        </div>
        <span aria-live="polite" className="text-sm text-muted">
          {visible.length} {visible.length === 1 ? "deck" : "decks"}
        </span>
      </div>

      {visible.length === 0 ? (
        <div className="rounded-[24px] border border-dashed border-border bg-background/70 px-6 py-10 text-center">
          <p className="text-lg font-semibold text-foreground">
            Nothing matches that
          </p>
          <p className="mx-auto mt-3 max-w-md text-sm leading-7 text-muted">
            Try a different search, or set the filter back to All.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((deck) => (
            <DeckCard
              key={deck.id}
              deck={deck}
              onStudy={() => onStudyDeck(deck.id)}
              onEdit={() => onEditDeck(deck.id)}
            />
          ))}
        </div>
      )}

      <p className="text-sm leading-7 text-muted">
        Cards you rate <strong className="text-foreground">Again</strong> come
        back sooner; <strong className="text-foreground">Easy</strong> pushes
        them further out.
      </p>
    </div>
  );
}
