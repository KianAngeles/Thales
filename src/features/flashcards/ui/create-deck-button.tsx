"use client";

import { useActionState, useId, useState } from "react";
import {
  createFlashcardDeckAction,
  type FlashcardDeckFormState,
} from "@/src/features/flashcards/actions/decks";
import { MAX_FLASHCARD_DECK_TITLE } from "@/src/features/flashcards/domain/limits";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Input } from "@/src/ui/input";

// One field, because one is all there is to decide.
//
// A deck's shape is its cards, and the student is about to write them — asking
// anything else here would be asking them to describe a deck that does not
// exist yet. The action redirects into the card editor on success, so there is
// no "saved" state to close on: either the page navigates, or a field error
// comes back and the dialog stays open holding what they typed.
//
// Owns its own open state, unlike CreateProjectDialog, because it is mounted
// from two places — the empty state and the library header — and neither has a
// reason to track it.

const initialState: FlashcardDeckFormState = {};

export function CreateDeckButton({
  variant = "primary",
  size = "md",
}: {
  variant?: "primary" | "secondary";
  size?: "sm" | "md";
}) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const [state, formAction, pending] = useActionState(
    createFlashcardDeckAction,
    initialState,
  );

  return (
    <>
      <Button type="button" variant={variant} size={size} onClick={() => setOpen(true)}>
        New deck
      </Button>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="New deck"
        description="Name it, then write the cards yourself. Nothing is generated and no document is needed."
      >
        <form action={formAction} className="space-y-5">
          <div>
            <label
              htmlFor={titleId}
              className="mb-1.5 block text-sm font-semibold text-foreground"
            >
              Deck name
            </label>
            <Input
              id={titleId}
              name="title"
              required
              maxLength={MAX_FLASHCARD_DECK_TITLE}
              autoComplete="off"
              placeholder="Pharmacology — drug classes"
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
            <p className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
              {state.message}
            </p>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Creating..." : "Create deck"}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
