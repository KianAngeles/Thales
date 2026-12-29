"use client";

import { useActionState, useId, useState, type ReactNode } from "react";
import {
  updateSummaryAction,
  type SummaryEditFormState,
} from "@/src/features/documents/actions/summaries";
import { RegeneratingNote, useRegenerating } from "@/src/features/documents/ui/detail/regenerating-context";
import { useReportPending } from "@/src/ui/app/pending-actions";
import { Button } from "@/src/ui/button";
import { Textarea } from "@/src/ui/textarea";
import { useOpenUntilSaved } from "@/src/ui/hooks/use-open-until-saved";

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
  useReportPending(pending);
  const [editing, setEditing] = useOpenUntilSaved(state);
  // The summary the student started from, once they typed something. A refresh
  // leaves typed text alone, so a newer summary would otherwise go unseen.
  const [typedOver, setTypedOver] = useState<string | null>(null);
  const waitNoteId = useId();
  const regenerating = useRegenerating();

  if (editing) {
    return (
      <form action={formAction} className="space-y-3">
        <input type="hidden" name="documentId" value={documentId} />

        {state.message ? (
          <div className="rounded-panel border border-warning/45 px-4 py-3 text-ui text-warning">
            {state.message}
          </div>
        ) : null}

        <label className="block space-y-2">
          <span className="text-label font-medium text-faint">
            Summary — Markdown is kept
          </span>
          <Textarea
            // Untouched, it follows a newer summary. Typed in, it stays as it is.
            key={typedOver ?? content}
            name="content"
            defaultValue={content}
            required
            rows={16}
            onChange={() => setTypedOver((started) => started ?? content)}
          />
          {state.fieldErrors?.content ? (
            <span className="text-ui text-warning">{state.fieldErrors.content}</span>
          ) : null}
        </label>

        {typedOver !== null && typedOver !== content && !pending ? (
          <p role="status" className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
            A new summary was saved while you were editing. Your text is still here. Saving it replaces the new
            summary; Cancel keeps the new one.
          </p>
        ) : null}
        <RegeneratingNote id={waitNoteId} keepsText />

        <div className="flex flex-wrap gap-3">
          <Button
            type="submit"
            size="sm"
            disabled={pending || regenerating}
            aria-describedby={regenerating ? waitNoteId : undefined}
          >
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
          onClick={() => {
            setTypedOver(null);
            setEditing(true);
          }}
        >
          Edit summary
        </Button>
        {editedAt ? (
          <span className="text-meta font-medium text-muted">
            Edited by you — regenerating replaces your version.
          </span>
        ) : null}
      </div>
    </div>
  );
}
