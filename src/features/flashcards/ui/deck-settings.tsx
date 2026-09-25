"use client";

import { useActionState, useId, useState } from "react";
import {
  deleteFlashcardDeckAction,
  renameFlashcardDeckAction,
  type FlashcardDeckFormState,
} from "@/src/features/flashcards/actions/decks";
import { MAX_FLASHCARD_DECK_TITLE } from "@/src/features/flashcards/domain/limits";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";
import { useOpenUntilSaved } from "@/src/ui/hooks/use-open-until-saved";

// The lifecycle a deck never had.
//
// Both live in the editor rather than on the deck card, for the reason the
// workspace gives for keeping edit affordances off the grid: that grid is a
// study surface, and there is nothing to misclick mid-recall here.
//
// Rename is offered on generated decks too. Regeneration rewrites the title
// back to "<document> flashcards", which is a surprise worth naming in the
// copy rather than a reason to refuse — making a hand-set title stick is a
// second feature with a column of its own.

const initialState: FlashcardDeckFormState = {};

export function DeckSettings({
  deckId,
  title,
  cardCount,
  hasSource,
}: {
  deckId: string;
  title: string;
  cardCount: number;
  /** A deck generated from a document, whose title regeneration overwrites. */
  hasSource: boolean;
}) {
  const titleId = useId();
  const [state, formAction, pending] = useActionState(
    renameFlashcardDeckAction,
    initialState,
  );
  const [renaming, setRenaming] = useOpenUntilSaved(state);
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="rounded-[28px] border border-border bg-surface/70 px-5 py-5">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
        Deck
      </p>

      {renaming ? (
        <form action={formAction} className="mt-3 space-y-3">
          <input type="hidden" name="flashcardSetId" value={deckId} />
          <div>
            <label htmlFor={titleId} className="sr-only">
              Deck name
            </label>
            <Input
              id={titleId}
              name="title"
              defaultValue={title}
              required
              maxLength={MAX_FLASHCARD_DECK_TITLE}
              autoComplete="off"
              aria-describedby={
                state.fieldErrors?.title ? `${titleId}-error` : undefined
              }
              aria-invalid={state.fieldErrors?.title ? true : undefined}
            />
            {state.fieldErrors?.title ? (
              <p id={`${titleId}-error`} className="mt-1.5 text-sm text-error">
                {state.fieldErrors.title}
              </p>
            ) : null}
          </div>
          {state.message ? (
            <p className="text-sm text-error">{state.message}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "Saving..." : "Save name"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setRenaming(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          <p className="mt-2.5 text-sm leading-7 text-foreground">{title}</p>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="mt-2"
            onClick={() => setRenaming(true)}
          >
            Rename deck
          </Button>
          {hasSource ? (
            <p className="mt-2 text-xs leading-6 text-muted">
              Regenerating this deck from its document renames it back.
            </p>
          ) : null}
        </>
      )}

      <div className="mt-5 border-t border-border pt-4">
        {confirming ? (
          // A typed-in-place confirmation rather than `window.confirm`, because
          // this takes more with it than a single card does: every card in the
          // deck and every schedule built on them.
          <form action={deleteFlashcardDeckAction} className="space-y-3">
            <input type="hidden" name="flashcardSetId" value={deckId} />
            <p className="text-sm leading-6 text-error">
              Delete “{title}”? Its {cardCount}{" "}
              {cardCount === 1 ? "card" : "cards"} and their review history go
              with it, and nothing in the app can restore them.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" variant="danger">
                Delete deck
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setConfirming(false)}
              >
                Keep it
              </Button>
            </div>
          </form>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-error"
            onClick={() => setConfirming(true)}
          >
            Delete deck
          </Button>
        )}
      </div>
    </div>
  );
}
