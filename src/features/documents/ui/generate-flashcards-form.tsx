"use client";

import { generateFlashcardsAction } from "@/src/features/flashcards/actions/flashcards";
import type { StudySetPrices } from "@/src/features/documents/domain/study-set-size";
import { DocumentStudySetForm } from "@/src/features/documents/ui/document-study-set-form";
import { replacedDeckWarning } from "@/src/features/documents/ui/replace-study-set-dialog";

type GenerateFlashcardsFormProps = {
  documentId: string;
  /** Worked out on the server from the stored document. */
  prices: StudySetPrices;
  /** The deck a new one would replace. */
  existing: { cards: number } | null;
};

export function GenerateFlashcardsForm({ documentId, prices, existing }: GenerateFlashcardsFormProps) {
  return (
    <DocumentStudySetForm
      kind="flashcards"
      noun="flashcards"
      action={generateFlashcardsAction}
      documentId={documentId}
      prices={prices}
      replaces={existing && { warning: replacedDeckWarning(existing.cards) }}
    />
  );
}
