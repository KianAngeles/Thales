"use client";

import { useActionState, useId } from "react";
import {
  createDocumentAction,
  type DocumentFormState,
} from "@/src/features/documents/actions/documents";
import { PrivateDetailsNote } from "@/src/features/documents/ui/private-details-note";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";
import { Textarea } from "@/src/ui/textarea";
import type { CollectionSummary } from "@/src/features/documents/domain/types";

export function CreateDocumentForm({
  collections,
}: {
  collections: CollectionSummary[];
}) {
  const [state, formAction, pending] = useActionState<DocumentFormState, FormData>(
    createDocumentAction,
    {},
  );
  const privateNoteId = useId();

  return (
    <form action={formAction} className="space-y-4">
      {state.message ? (
        <div className="rounded-panel border border-warning/45 px-4 py-3 text-ui text-warning">
          {state.message}
        </div>
      ) : null}

      <label className="block space-y-2">
        <span className="text-ui font-semibold text-foreground">Title</span>
        <Input
          name="title"
          placeholder="Lecture 4: Cellular Respiration"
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
            defaultValue=""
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
        <span className="text-ui font-semibold text-foreground">Content</span>
        <Textarea
          name="content"
          placeholder="Paste lecture notes, textbook excerpts, or study material here."
          required
          aria-describedby={privateNoteId}
        />
        {state.fieldErrors?.content ? (
          <span className="text-ui text-warning">{state.fieldErrors.content}</span>
        ) : null}
      </label>

      <PrivateDetailsNote id={privateNoteId} />

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? "Creating document..." : "Create document"}
      </Button>
    </form>
  );
}
