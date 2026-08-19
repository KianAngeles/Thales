"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FlashcardDeckEditor } from "@/app/_components/flashcards/flashcard-deck-editor";
import { FlashcardReviewSurface } from "@/app/_components/flashcards/flashcard-review-surface";
import { Button } from "@/app/_components/ui/button";
import { Card, CardDescription, CardTitle } from "@/app/_components/ui/card";
import type { FlashcardSetSnapshot } from "@/app/_lib/flashcards";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
});

function formatDisplayDate(value: Date | string) {
  return dateFormatter.format(typeof value === "string" ? new Date(value) : value);
}

type FlashcardsWorkspaceProps = {
  flashcardSets: FlashcardSetSnapshot[];
};

export function FlashcardsWorkspace({
  flashcardSets,
}: FlashcardsWorkspaceProps) {
  const searchParams = useSearchParams();
  const requestedSetId = searchParams.get("set")?.trim() || null;
  const setMap = useMemo(
    () => new Map(flashcardSets.map((set) => [set.id, set])),
    [flashcardSets],
  );
  const activeSet =
    (requestedSetId ? setMap.get(requestedSetId) : null) ?? flashcardSets[0] ?? null;

  // Reviewing and fixing are different intents, so they are different views
  // rather than edit affordances hung off the review card — nothing to
  // misclick while you are mid-recall.
  const [editing, setEditing] = useState(false);

  function openSet(setId: string) {
    if (activeSet?.id === setId) {
      return;
    }

    setEditing(false);
    window.history.pushState(null, "", `/flashcards?set=${setId}`);
  }

  return (
    <section className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]">
      <Card className="h-fit">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
          Saved sets
        </p>
        <CardTitle className="mt-3 text-2xl">Review by document</CardTitle>
        <CardDescription className="mt-3 text-base">
          Each set stays attached to the source document that generated it.
        </CardDescription>

        <div className="mt-6 grid gap-3">
          {flashcardSets.map((set) => {
            const active = activeSet?.id === set.id;

            return (
              <button
                key={set.id}
                type="button"
                onClick={() => openSet(set.id)}
                className={[
                  "rounded-[24px] border px-5 py-5 text-left",
                  active
                    ? "border-primary/25 bg-primary/10"
                    : "border-border bg-background/70 hover:border-primary/20 hover:bg-surface-strong/70",
                ].join(" ")}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-lg font-semibold text-foreground">
                      {set.document.title}
                    </p>
                    <p className="mt-2 text-sm leading-7 text-muted">
                      {set.cards.length} cards saved in this deck.
                    </p>
                  </div>
                  <span className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                    {set.generationCount} runs
                  </span>
                </div>
                <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs uppercase tracking-[0.14em] text-muted">
                  <span>Updated {formatDisplayDate(set.updatedAt)}</span>
                  <span>Model {set.model}</span>
                </div>
              </button>
            );
          })}
        </div>
      </Card>

      {activeSet ? (
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              {editing ? "Edit deck" : "Review surface"}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setEditing((value) => !value)}
            >
              {editing ? "Done editing" : "Edit deck"}
            </Button>
          </div>
          <CardTitle className="mt-3 text-2xl">{activeSet.title}</CardTitle>
          <CardDescription className="mt-3 text-base">
            {editing ? "Fix a card's wording without losing its review schedule, for " : "Active recall for "}
            <Link
              href={`/documents/${activeSet.documentId}`}
              className="font-semibold text-primary"
            >
              {activeSet.document.title}
            </Link>
            .
          </CardDescription>

          <div className="mt-6">
            {editing ? (
              <FlashcardDeckEditor
                key={`${activeSet.id}:edit`}
                flashcardSetId={activeSet.id}
                cards={activeSet.cards}
              />
            ) : (
              <FlashcardReviewSurface
                key={activeSet.id}
                flashcardSet={activeSet}
              />
            )}
          </div>
        </Card>
      ) : null}
    </section>
  );
}
