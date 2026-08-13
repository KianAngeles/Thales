"use client";

import { useActionState } from "react";
import {
  generateFlashcardsAction,
  type FlashcardFormState,
} from "@/app/_actions/flashcards";
import { Button } from "@/app/_components/ui/button";
import { Spinner } from "@/app/_components/ui/spinner";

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

      <Button type="submit" size="lg" disabled={pending} className="gap-2">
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
