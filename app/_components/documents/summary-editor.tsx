"use client";

import { useActionState, type ReactNode } from "react";
import {
  updateSummaryAction,
  type SummaryEditFormState,
} from "@/app/_actions/summaries";
import { Button } from "@/app/_components/ui/button";
import { Textarea } from "@/app/_components/ui/textarea";
import { useOpenUntilSaved } from "@/app/_lib/hooks/use-open-until-saved";

// A summary is the one saved output read straight through rather than sampled,
// so a wrong sentence in it gets read every time. Regenerating replaces the
// whole thing and spends a provider request; this fixes the sentence.

type SummaryEditorProps = {
  documentId: string;
  content: string;
  editedAt: Date | string | null;
  /** The rendered, read-only summary shown when the editor is closed. */
  children: ReactNode;
};

export function SummaryEditor({
  documentId,
  content,
  editedAt,
  children,
}: SummaryEditorProps) {
  const [state, formAction, pending] = useActionState<
    SummaryEditFormState,
    FormData
  >(updateSummaryAction, {});
  const [editing, setEditing] = useOpenUntilSaved(state);

  if (editing) {
    return (
      <form action={formAction} className="space-y-3">
        <input type="hidden" name="documentId" value={documentId} />

        {state.message ? (
          <div className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
            {state.message}
          </div>
        ) : null}

        <label className="block space-y-2">
          <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
            Summary — Markdown is kept
          </span>
          <Textarea name="content" defaultValue={content} required rows={16} />
          {state.fieldErrors?.content ? (
            <span className="text-sm text-error">{state.fieldErrors.content}</span>
          ) : null}
        </label>

        <div className="flex flex-wrap gap-3">
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? "Saving..." : "Save summary"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setEditing(false)}
          >
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-3">
      {children}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setEditing(true)}
        >
          Edit summary
        </Button>
        {editedAt ? (
          <span className="text-xs font-medium text-muted">
            Edited by you — regenerating replaces your version.
          </span>
        ) : null}
      </div>
    </div>
  );
}
