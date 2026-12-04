"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FlashcardDeckEditor } from "@/src/features/flashcards/ui/flashcard-deck-editor";
import { DeckBrowser } from "@/src/features/flashcards/ui/deck-browser";
import { DeckSettings } from "@/src/features/flashcards/ui/deck-settings";
import { Button } from "@/src/ui/button";
import { SubpageHeader } from "@/src/ui/app/subpage-header";
import { StatStrip } from "@/src/ui/stat-strip";
import { formatDisplayDate } from "@/src/ui/format/dates";
import { summarizeDeck } from "@/src/features/flashcards/domain/maturity";
import { getFlashcardDeckSource } from "@/src/features/flashcards/domain/source";
import type { FlashcardSetSnapshot } from "@/src/features/flashcards/domain/types";

type FlashcardsWorkspaceProps = {
  flashcardSets: FlashcardSetSnapshot[];
};

function plural(count: number, one: string) {
  return `${count} ${count === 1 ? one : `${one}s`}`;
}

/**
 * One deck on /flashcards: browsing it, or `?view=edit` for the editor.
 * Reviewing and fixing stay different views rather than edit affordances
 * hung off the card — nothing to misclick mid-recall.
 *
 * The deck library lives on /study. Switching between browse and edit is a
 * `pushState`: both are drawn from data the page already has.
 */
export function FlashcardsWorkspace({ flashcardSets }: FlashcardsWorkspaceProps) {
  const searchParams = useSearchParams();
  const requestedSetId = searchParams.get("set")?.trim() || null;
  const editing = searchParams.get("view") === "edit";
  const activeSet = requestedSetId ? (flashcardSets.find((set) => set.id === requestedSetId) ?? null) : null;

  if (!activeSet) {
    // The page only renders this for a deck it found; this is one deleted
    // from another tab between the fetch and a navigation.
    return null;
  }

  function openView(view?: "edit") {
    const query = new URLSearchParams({ set: activeSet!.id });

    if (view) {
      query.set("view", view);
    }

    window.history.pushState(null, "", `/flashcards?${query.toString()}`);
  }

  const source = getFlashcardDeckSource(activeSet);
  const summary = summarizeDeck(activeSet.cards);
  const origin = source ? (
    <>
      From{" "}
      <Link href={source.href} className="text-muted hover:text-foreground hover:underline">
        {source.title}
      </Link>
    </>
  ) : (
    "Made by you"
  );

  if (editing) {
    const correctedCount = activeSet.cards.filter((card) => card.editedAt).length;

    return (
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5">
        <SubpageHeader
          backLabel={activeSet.title}
          onBack={() => openView()}
          title="Edit deck"
          description={
            <>
              {activeSet.title} · {plural(summary.total, "card")}
            </>
          }
          actions={
            <Button size="sm" onClick={() => openView()}>
              Done editing
            </Button>
          }
        />

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
          <div className="flex min-w-0 flex-col gap-3">
            <p className="text-muted">Correct a card by hand. Editing keeps its review schedule; deleting drops it.</p>
            <FlashcardDeckEditor key={`${activeSet.id}:edit`} flashcardSetId={activeSet.id} cards={activeSet.cards} />
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            <StatStrip
              stats={[
                { label: "Mastered", value: `${summary.mastered} / ${summary.total}` },
                { label: "Corrected by you", value: `${correctedCount} / ${summary.total}` },
              ]}
            />

            <DeckSettings
              deckId={activeSet.id}
              title={activeSet.title}
              cardCount={summary.total}
              hasSource={source !== null}
            />

            <section aria-labelledby="deck-source" className="flex flex-col gap-1.5 rounded-panel border border-border p-4">
              <h2 id="deck-source" className="text-meta font-medium text-faint">
                Source
              </h2>
              <p className="text-foreground">
                {source ? (
                  <Link href={source.href} className="hover:underline">
                    {source.title}
                  </Link>
                ) : (
                  "You made this deck"
                )}
              </p>
              <p className="font-mono text-meta text-faint">
                Updated {formatDisplayDate(activeSet.updatedAt)}
                {activeSet.model ? ` · ${plural(activeSet.generationCount, "run")} · ${activeSet.model}` : ""}
              </p>
            </section>

            <p className="rounded-panel border border-warning/45 px-4 py-3 leading-6 text-warning">
              Deleting a card drops its review history with it, and nothing in the app can restore it. Regenerating
              the deck replaces every card and every schedule.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5">
      <SubpageHeader
        backLabel="Study"
        backHref="/study"
        title={activeSet.title}
        description={
          <>
            {plural(summary.total, "card")} · {summary.due} due · {summary.mastered} mastered · {origin}
          </>
        }
        actions={
          <Button size="sm" variant="secondary" onClick={() => openView("edit")}>
            Edit deck
          </Button>
        }
      />

      <DeckBrowser key={activeSet.id} cards={activeSet.cards} />
    </div>
  );
}
