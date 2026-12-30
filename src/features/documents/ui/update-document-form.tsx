"use client";

import { useActionState, useId } from "react";
import {
  updateDocumentAction,
  type DocumentFormState,
} from "@/src/features/documents/actions/documents";
import { PrivateDetailsNote } from "@/src/features/documents/ui/private-details-note";
import { RegeneratingNote, useRegenerating } from "@/src/features/documents/ui/detail/regenerating-context";
import { useReportPending } from "@/src/ui/app/pending-actions";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";
import { Textarea } from "@/src/ui/textarea";
import type { CollectionSummary } from "@/src/features/documents/domain/types";

type UpdateDocumentFormProps = {
  document: {
    id: string;
    title: string;
    content: string;
    storagePath: string | null;
    originalFileName: string | null;
    collectionId: string | null;
  };
  collections: CollectionSummary[];
};

export function UpdateDocumentForm({ document, collections }: UpdateDocumentFormProps) {
  const contentRequired = !document.storagePath;

  const [state, formAction, pending] = useActionState<DocumentFormState, FormData>(
    updateDocumentAction,
    {},
  );
  useReportPending(pending);
  const privateNoteId = useId();
  const waitNoteId = useId();
  const regenerating = useRegenerating();

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="documentId" value={document.id} />

      {state.message ? (
        <div className="rounded-panel border border-warning/45 px-4 py-3 text-ui text-warning">
          {state.message}
        </div>
      ) : null}

      <label className="block space-y-2">
        <span className="text-ui font-semibold text-foreground">Title</span>
        <Input
          name="title"
          defaultValue={document.title}
          maxLength={120}
          required
        />
        {state.fieldErrors?.title ? (
          <span className="text-ui text-warning">{state.fieldErrors.title}</span>
        ) : null}
      </label>

      {collections.length > 0 ? (
        <label className="block space-y-2">
          <span className="text-ui font-semibold text-foreground">Collection</span>
          <select
            name="collectionId"
            defaultValue={document.collectionId ?? ""}
            className="h-12 w-full rounded-panel border border-border bg-surface px-4 text-ui text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-ring"
          >
            <option value="">No collection</option>
            {collections.map((collection) => (
              <option key={collection.id} value={collection.id}>
                {collection.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <label className="block space-y-2">
        <span className="text-ui font-semibold text-foreground">
          {contentRequired ? "Content" : "Notes and extracted text"}
        </span>
        <Textarea
          name="content"
          defaultValue={document.content}
          required={contentRequired}
          aria-describedby={privateNoteId}
          placeholder={
            contentRequired
              ? "Paste lecture notes, textbook excerpts, or study material here."
              : "Add your own notes while the uploaded PDF waits for extraction."
          }
        />
        {state.fieldErrors?.content ? (
          <span className="text-ui text-warning">{state.fieldErrors.content}</span>
        ) : null}
      </label>

      <PrivateDetailsNote id={privateNoteId} />

      <RegeneratingNote id={waitNoteId} keepsText />

      <div className="flex flex-col gap-3 sm:flex-row">
        <Button
          type="submit"
          size="lg"
          disabled={pending || regenerating}
          aria-describedby={regenerating ? waitNoteId : undefined}
        >
          {pending ? "Saving changes..." : "Save changes"}
        </Button>
        <p className="text-ui leading-7 text-muted">
          {document.storagePath
            ? `The attached PDF${document.originalFileName ? ` (${document.originalFileName})` : ""} stays on the record while you add optional notes here.`
            : "This keeps the document detail route ready for summaries, flashcards, and quizzes without changing the document editing surface."}
        </p>
      </div>
    </form>
  );
}
