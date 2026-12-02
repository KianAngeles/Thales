"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FlashcardDeckEditor } from "@/src/features/flashcards/ui/flashcard-deck-editor";
import { FlashcardReviewSurface } from "@/src/features/flashcards/ui/flashcard-review-surface";
import { DeckLibrary } from "@/src/features/flashcards/ui/deck-library";
import { Button } from "@/src/ui/button";
import { ScreenHeader } from "@/src/ui/app/screen-header";
import { StatStrip } from "@/src/ui/stat-strip";
import { AlertTriangleIcon } from "@/src/ui/icons";
import { formatDisplayDate } from "@/src/ui/format/dates";
import { summarizeDeck } from "@/src/features/flashcards/domain/maturity";
import { getFlashcardDeckSource } from "@/src/features/flashcards/domain/source";
import { DeckSettings } from "@/src/features/flashcards/ui/deck-settings";
import type { FlashcardSetSnapshot } from "@/src/features/flashcards/domain/types";

type FlashcardsWorkspaceProps = {
  flashcardSets: FlashcardSetSnapshot[];
  dueCount: number;
  currentStreak: number | null;
  /**
   * Study shows the deck library above the quiz library and is the only place
   * either library lives now. There, opening a deck is a real navigation to
   * `/flashcards?set=…` — Study cannot render the deck in place, because a
   * `?set=` on /study would be ambiguous between a deck and a quiz.
   */
  libraryOnly?: boolean;
};

/**
 * The router for /flashcards, deliberately shaped like the one on /quizzes:
 * no `?set=` is the library, a deck opens into study, and `?view=edit` opens
 * the editor. Reviewing and fixing stay different views rather than edit
 * affordances hung off the card — nothing to misclick mid-recall.
 */
export function FlashcardsWorkspace({
  flashcardSets,
  dueCount,
  currentStreak,
  libraryOnly = false,
}: FlashcardsWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedSetId = searchParams.get("set")?.trim() || null;
  const editing = searchParams.get("view") === "edit";

  const setMap = useMemo(
    () => new Map(flashcardSets.map((set) => [set.id, set])),
    [flashcardSets],
  );
  // No fallback to the first deck: the library is its own screen.
  const activeSet =
    !libraryOnly && requestedSetId ? (setMap.get(requestedSetId) ?? null) : null;

  function navigate(setId?: string, view?: "edit") {
    // The library moved to Study, so "All decks" is a real navigation there
    // rather than a pushState back to a bare /flashcards that now redirects.
    if (!setId) {
      router.push("/study");
      return;
    }

    const query = new URLSearchParams({ set: setId });

    if (view) {
      query.set("view", view);
    }

    const href = `/flashcards?${query.toString()}`;

    if (libraryOnly) {
      router.push(href);
      return;
    }

    window.history.pushState(null, "", href);
  }

  if (!activeSet) {
    return (
      <DeckLibrary
        headingLevel={libraryOnly ? 2 : 1}
        decks={flashcardSets}
        dueCount={dueCount}
        currentStreak={currentStreak}
        onStudyDeck={(deckId) => navigate(deckId)}
        onEditDeck={(deckId) => navigate(deckId, "edit")}
      />
    );
  }

  const source = getFlashcardDeckSource(activeSet);

  // Runs and model only for a deck something generated. On a hand-written one
  // they would read "Runs 0" and "Model null", which is noise dressed as data.
  const meta = activeSet.model
    ? [
        `${activeSet.cards.length} cards`,
        `Runs ${activeSet.generationCount}`,
        `Model ${activeSet.model}`,
      ]
    : [`${activeSet.cards.length} cards`];

  if (editing) {
    const summary = summarizeDeck(activeSet.cards);
    const correctedCount = activeSet.cards.filter((card) => card.editedAt).length;

    return (
      <div className="grid gap-6">
        <ScreenHeader
          backLabel="All decks"
          onBack={() => navigate()}
          meta={meta}
        >
          <Button size="sm" variant="secondary" onClick={() => navigate(activeSet.id)}>
            Done editing
          </Button>
        </ScreenHeader>

        <div className="grid gap-6 xl:grid-cols-[1.55fr_1fr] xl:items-start">
          <div className="grid gap-5">
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Edit deck
              </p>
              <h1 className="text-wrap-balance text-3xl leading-tight">
                {activeSet.title}
              </h1>
              <p className="text-base leading-8 text-muted">
                Correct a card by hand. Editing keeps its review schedule;
                deleting drops it.
              </p>
            </div>

            <FlashcardDeckEditor
              key={`${activeSet.id}:edit`}
              flashcardSetId={activeSet.id}
              cards={activeSet.cards}
            />
          </div>

          <div className="grid gap-5">
            <div className="overflow-hidden rounded-[28px] border border-border bg-surface shadow-[var(--shadow-soft)]">
              <p className="border-b border-border px-5 py-4 text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Deck health
              </p>
              <StatStrip
                className="rounded-none border-0"
                stats={[
                  {
                    label: "Mastered",
                    value: `${summary.mastered} / ${summary.total}`,
                  },
                  {
                    label: "Corrected by you",
                    value: `${correctedCount} / ${summary.total}`,
                  },
                ]}
              />
            </div>

            <DeckSettings
              deckId={activeSet.id}
              title={activeSet.title}
              cardCount={summary.total}
              hasSource={source !== null}
            />

            <div className="rounded-[28px] border border-error/30 bg-error/8 px-5 py-5">
              <p className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-error">
                <AlertTriangleIcon className="size-4" />
                Careful
              </p>
              <p className="mt-2.5 text-sm leading-7 text-foreground">
                Deleting a card drops its spaced-repetition history with it, and
                nothing in the app can restore it. Regenerating the deck deletes
                every card and every schedule.
              </p>
            </div>

            <div className="rounded-[28px] border border-border bg-surface/70 px-5 py-5">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Source
              </p>
              <p className="mt-2.5 text-sm leading-7">
                {source ? (
                  <Link
                    href={source.href}
                    className="font-semibold text-primary hover:underline"
                  >
                    {source.title}
                  </Link>
                ) : (
                  <span className="font-semibold text-foreground">
                    You made this deck
                  </span>
                )}
                <br />
                <span className="text-muted">
                  Updated {formatDisplayDate(activeSet.updatedAt)}
                  {activeSet.model ? (
                    <>
                      {" · "}
                      {activeSet.generationCount}{" "}
                      {activeSet.generationCount === 1 ? "run" : "runs"} ·{" "}
                      {activeSet.model}
                    </>
                  ) : null}
                </span>
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-6">
      <ScreenHeader backLabel="All decks" onBack={() => navigate()} meta={meta}>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => navigate(activeSet.id, "edit")}
        >
          Edit deck
        </Button>
      </ScreenHeader>

      <FlashcardReviewSurface key={activeSet.id} flashcardSet={activeSet} />
    </div>
  );
}
