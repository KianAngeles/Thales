"use client";

import { useFormStatus } from "react-dom";
import { deleteDocumentAction } from "@/src/features/documents/actions/documents";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";

// Replaces the permanent "Danger zone" panel that used to sit at the bottom of
// this page. A destructive control that is always on screen is either ignored
// or hit by accident; behind a confirmation it can name exactly what is about
// to go, which the old panel could not.

function ConfirmButton() {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant="danger" disabled={pending}>
      {pending ? "Deleting..." : "Delete document"}
    </Button>
  );
}

type DeleteDocumentDialogProps = {
  open: boolean;
  onClose: () => void;
  documentId: string;
  title: string;
  summaryCount: number;
  flashcardCount: number;
  quizQuestionCount: number;
};

function describeLosses(counts: {
  summaryCount: number;
  flashcardCount: number;
  quizQuestionCount: number;
}) {
  const parts = [
    counts.summaryCount > 0 ? "its saved summary" : null,
    counts.flashcardCount > 0
      ? `${counts.flashcardCount} flashcard${counts.flashcardCount === 1 ? "" : "s"}`
      : null,
    counts.quizQuestionCount > 0
      ? `${counts.quizQuestionCount} quiz question${counts.quizQuestionCount === 1 ? "" : "s"}`
      : null,
  ].filter((part): part is string => part !== null);

  if (parts.length === 0) {
    return null;
  }

  if (parts.length === 1) {
    return parts[0];
  }

  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

export function DeleteDocumentDialog({
  open,
  onClose,
  documentId,
  title,
  summaryCount,
  flashcardCount,
  quizQuestionCount,
}: DeleteDocumentDialogProps) {
  const losses = describeLosses({ summaryCount, flashcardCount, quizQuestionCount });

  return (
    <Dialog open={open} onClose={onClose} title="Delete this document?">
      <p className="text-sm leading-7 text-muted">
        Deleting removes &ldquo;{title}&rdquo; from your workspace immediately
        {losses ? `, along with ${losses}` : ""}. This can&apos;t be undone.
      </p>

      <form action={deleteDocumentAction} className="mt-6 flex justify-end gap-3">
        <input type="hidden" name="documentId" value={documentId} />
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <ConfirmButton />
      </form>
    </Dialog>
  );
}
