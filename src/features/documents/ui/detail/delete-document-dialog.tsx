"use client";

import { useId } from "react";
import { useFormStatus } from "react-dom";
import { deleteDocumentAction } from "@/src/features/documents/actions/documents";
import { RegeneratingNote, useRegenerating } from "@/src/features/documents/ui/detail/regenerating-context";
import { trackAction } from "@/src/ui/app/pending-actions";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";

// Replaces the permanent "Danger zone" panel that used to sit at the bottom of
// this page. A destructive control that is always on screen is either ignored
// or hit by accident; behind a confirmation it can name exactly what is about
// to go, which the old panel could not.

function ConfirmButton({ noteId }: { noteId: string }) {
  const { pending } = useFormStatus();
  const regenerating = useRegenerating();

  return (
    <Button type="submit" variant="danger" disabled={pending || regenerating} aria-describedby={regenerating ? noteId : undefined}>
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
  /** Research projects whose sources use this document; 0 or absent shows nothing. */
  researchUseCount?: number;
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
  researchUseCount = 0,
}: DeleteDocumentDialogProps) {
  const noteId = useId();
  const losses = describeLosses({ summaryCount, flashcardCount, quizQuestionCount });

  return (
    <Dialog open={open} onClose={onClose} title="Delete this document?">
      <p className="text-ui leading-7 text-muted">
        Deleting removes &ldquo;{title}&rdquo; from your workspace immediately
        {losses ? `, along with ${losses}` : ""}. This can&apos;t be undone.
      </p>

      {researchUseCount > 0 ? (
        <p className="mt-3 text-ui leading-7 text-muted">
          {`Used as a source in ${researchUseCount} research ${researchUseCount === 1 ? "project" : "projects"}. Those sources keep their citation and card, but lose the PDF.`}
        </p>
      ) : null}

      {/* Counted here: the dialog, and the button with it, can be closed meanwhile. */}
      <form
        action={(formData) => trackAction(deleteDocumentAction(formData))}
        className="mt-6 flex flex-wrap items-center justify-end gap-3"
      >
        <RegeneratingNote id={noteId} />
        <input type="hidden" name="documentId" value={documentId} />
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <ConfirmButton noteId={noteId} />
      </form>
    </Dialog>
  );
}
