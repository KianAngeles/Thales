"use client";

import { useActionState } from "react";
import {
  generateFlashcardsAction,
  type FlashcardFormState,
} from "@/src/features/flashcards/actions/flashcards";
import { Button } from "@/src/ui/button";
import { Spinner } from "@/src/ui/spinner";

type GenerateFlashcardsFormProps = {
  documentId: string;
  hasFlashcards: boolean;
};

export function GenerateFlashcardsForm({
  documentId,
  hasFlashcards,
}: GenerateFlashcardsFormProps) {
  const [state, formAction, pending] = useActionState<
    FlashcardFormState,
    FormData
  >(generateFlashcardsAction, {});

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="documentId" value={documentId} />

      {state.message ? (
        <div className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {state.message}
        </div>
      ) : null}

      {/* Regenerating is never the next step, so it does not wear the
          page's one primary button; generating for the first time is. */}
      <Button
        type="submit"
        variant={hasFlashcards ? "secondary" : "primary"}
        size={hasFlashcards ? "sm" : "lg"}
        disabled={pending}
      >
        {pending ? <Spinner className="size-4 animate-spin" /> : null}
        {pending
          ? "Generating flashcards..."
          : hasFlashcards
            ? "Regenerate flashcards"
            : "Generate flashcards"}
      </Button>
    </form>
  );
}
