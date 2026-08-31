"use client";

import { useActionState } from "react";
import {
  updateDocumentAction,
  type DocumentFormState,
} from "@/src/features/documents/actions/documents";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";
import { Textarea } from "@/src/ui/textarea";
import type { CollectionSummary } from "@/src/features/documents/server/collections";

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

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="documentId" value={document.id} />

      {state.message ? (
        <div className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {state.message}
        </div>
      ) : null}

      <label className="block space-y-2">
        <span className="text-sm font-semibold text-foreground">Title</span>
        <Input
          name="title"
          defaultValue={document.title}
          maxLength={120}
          required
        />
        {state.fieldErrors?.title ? (
          <span className="text-sm text-error">{state.fieldErrors.title}</span>
        ) : null}
      </label>

      {collections.length > 0 ? (
        <label className="block space-y-2">
          <span className="text-sm font-semibold text-foreground">Collection</span>
          <select
            name="collectionId"
            defaultValue={document.collectionId ?? ""}
            className="h-12 w-full rounded-2xl border border-border bg-surface px-4 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-ring"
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
        <span className="text-sm font-semibold text-foreground">
          {contentRequired ? "Content" : "Notes and extracted text"}
        </span>
        <Textarea
          name="content"
          defaultValue={document.content}
          required={contentRequired}
          placeholder={
            contentRequired
              ? "Paste lecture notes, textbook excerpts, or study material here."
              : "Add your own notes while the uploaded PDF waits for extraction."
          }
        />
        {state.fieldErrors?.content ? (
          <span className="text-sm text-error">{state.fieldErrors.content}</span>
        ) : null}
      </label>

      <div className="flex flex-col gap-3 sm:flex-row">
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? "Saving changes..." : "Save changes"}
        </Button>
        <p className="text-sm leading-7 text-muted">
          {document.storagePath
            ? `The attached PDF${document.originalFileName ? ` (${document.originalFileName})` : ""} stays on the record while you add optional notes here.`
            : "This keeps the document detail route ready for summaries, flashcards, and quizzes without changing the document editing surface."}
        </p>
      </div>
    </form>
  );
}
