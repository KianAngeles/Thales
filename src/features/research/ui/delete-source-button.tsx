"use client";

import { useActionState, useState } from "react";
import {
  deleteSourceAction,
  type SourceFormState,
} from "@/src/features/research/actions/sources";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";

// Removing a source, behind a confirmation.
//
// A confirmation rather than a plain button because this takes the notes with
// it — `ResearchNote.sourceId` cascades — and a quotation the student typed at
// two in the morning is the one thing in a project that nothing can
// regenerate. The dialog says so rather than asking "are you sure" and leaving
// them to guess what is at stake.
//
// The uploaded PDF is deliberately left alone: it is a Document, it may back a
// summary or a quiz elsewhere in the app, and deleting a citation is not a
// request to delete the file.

export function DeleteSourceButton({
  projectId,
  sourceId,
  title,
  noteCount,
}: {
  projectId: string;
  sourceId: string;
  title: string;
  noteCount: number;
}) {
  const [state, formAction, pending] = useActionState<SourceFormState, FormData>(
    deleteSourceAction,
    {},
  );
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant="danger"
        size="sm"
        onClick={() => setOpen(true)}
      >
        Remove this source
      </Button>

      <Dialog open={open} onClose={() => setOpen(false)} title="Remove this source?">
        <p className="text-sm leading-7 text-muted">
          {`“${title}” leaves this project, along with its card and its triage. It stops counting toward the source limit.`}
        </p>

        {noteCount > 0 ? (
          <p className="mt-3 rounded-2xl border border-warning/15 bg-warning/10 px-4 py-3 text-sm leading-6 text-warning">
            {`${noteCount} note${noteCount === 1 ? "" : "s"} you wrote against this source ${noteCount === 1 ? "goes" : "go"} with it. Nothing can bring ${noteCount === 1 ? "it" : "them"} back.`}
          </p>
        ) : null}

        <p className="mt-3 text-sm leading-6 text-muted">
          The uploaded PDF stays in your documents — removing a citation is not
          a request to delete the file.
        </p>

        {state.message ? (
          <p className="mt-3 rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm leading-6 text-error">
            {state.message}
          </p>
        ) : null}

        <form action={formAction} className="mt-6 flex justify-end gap-3">
          <input type="hidden" name="sourceId" value={sourceId} />
          <input type="hidden" name="projectId" value={projectId} />
          <Button
            type="button"
            variant="secondary"
            onClick={() => setOpen(false)}
            disabled={pending}
          >
            Keep it
          </Button>
          <Button type="submit" variant="danger" disabled={pending}>
            {pending ? "Removing..." : "Remove source"}
          </Button>
        </form>
      </Dialog>
    </>
  );
}
