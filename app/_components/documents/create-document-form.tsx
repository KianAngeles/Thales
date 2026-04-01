"use client";

import { useActionState } from "react";
import {
  createDocumentAction,
  type DocumentFormState,
} from "@/app/_actions/documents";
import { Button } from "@/app/_components/ui/button";
import { Input } from "@/app/_components/ui/input";
import { Textarea } from "@/app/_components/ui/textarea";

export function CreateDocumentForm() {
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
