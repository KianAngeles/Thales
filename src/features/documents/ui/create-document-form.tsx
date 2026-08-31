"use client";

import { useActionState } from "react";
import {
  createDocumentAction,
  type DocumentFormState,
} from "@/src/features/documents/actions/documents";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";
import { Textarea } from "@/src/ui/textarea";
import type { CollectionSummary } from "@/src/features/documents/server/collections";

export function CreateDocumentForm({
  collections,
}: {
  collections: CollectionSummary[];
}) {
  const [state, formAction, pending] = useActionState<DocumentFormState, FormData>(
    createDocumentAction,
    {},
  );

  return (
    <form action={formAction} className="space-y-4">
      {state.message ? (
        <div className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {state.message}
        </div>
      ) : null}

      <label className="block space-y-2">
        <span className="text-sm font-semibold text-foreground">Title</span>
        <Input
          name="title"
          placeholder="Lecture 4: Cellular Respiration"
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
            defaultValue=""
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
        <span className="text-sm font-semibold text-foreground">Content</span>
        <Textarea
          name="content"
          placeholder="Paste lecture notes, textbook excerpts, or study material here."
          required
        />
        {state.fieldErrors?.content ? (
          <span className="text-sm text-error">{state.fieldErrors.content}</span>
        ) : null}
      </label>

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? "Creating document..." : "Create document"}
      </Button>
    </form>
  );
}
