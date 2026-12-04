"use client";

import { useActionState, useState } from "react";
import {
  assignNoteAction,
  type OutlineFormState,
} from "@/src/features/research/actions/outline";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";

// Filing notes under a section.
//
// **A note has one section, a source has many**, and that difference is the whole
// reason this is not a copy of `source-assignment.tsx`.
// `ResearchNote.sectionId` is a scalar, so filing a note under a section takes it
// off whichever section it was under before. That is a move, not a toggle, and
// the row says where a note currently sits so a student is not surprised by it.
//
// Buttons rather than drag-and-drop, for the reasons `source-order-controls.tsx`
// records: reachable from every input device, announceable, and usable on a phone
// inside a scrolling list.

export type AssignableNoteRow = {
  id: string;
  kind: string;
  /** Trimmed for the row — a note can run to four thousand characters. */
  preview: string;
  /** The section it is filed under now, or null for the project-level list. */
  sectionId: string | null;
  /** That section's title, when it is a different section from this one. */
  sectionTitle: string | null;
  /** The paper it came from, when it has one. */
  sourceTitle: string | null;
};

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="size-3.5">
      <path
        d="M5 13l4 4L19 7"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function NoteToggle({
  projectId,
  sectionId,
  note,
}: {
  projectId: string;
  sectionId: string;
  note: AssignableNoteRow;
}) {
  const [state, formAction, pending] = useActionState<OutlineFormState, FormData>(
    assignNoteAction,
    {},
  );

  const here = note.sectionId === sectionId;
  const elsewhere = !here && note.sectionId !== null;

  return (
    <li className="space-y-1">
      <form action={formAction}>
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="noteId" value={note.id} />
        {/* The destination, not a toggle: an empty value returns the note to the
            project-level list. Stating where it should end up means a
            double-submit lands on the same value rather than flipping twice. */}
        <input
          type="hidden"
          name="sectionId"
          value={here ? "" : sectionId}
        />
        <button
          type="submit"
          disabled={pending}
          aria-pressed={here}
          className="flex w-full items-start gap-2.5 rounded-control px-2 py-1.5 text-left transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-55"
        >
          <span
            aria-hidden
            className={[
              "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
              here
                ? "border-primary bg-primary text-on-primary"
                : "border-border bg-surface text-transparent",
            ].join(" ")}
          >
            <CheckIcon />
          </span>
          <span className="min-w-0 flex-1 space-y-0.5">
            <span className="block text-ui leading-6 text-foreground">
              {note.preview}
            </span>
            <span className="block text-meta leading-5 text-muted">
              {note.kind.toLowerCase()}
              {note.sourceTitle ? ` · ${note.sourceTitle}` : ""}
              {/* Said up front, because filing it here moves it. A student who
                  did not know it was somewhere else would experience this as a
                  note going missing from another section. */}
              {elsewhere ? ` · filed under ${note.sectionTitle}` : ""}
            </span>
          </span>
        </button>
      </form>

      {state.message ? (
        <p className="px-2 text-meta leading-5 text-warning">{state.message}</p>
      ) : null}
    </li>
  );
}

export function NoteAssignment({
  projectId,
  sectionId,
  sectionTitle,
  notes,
}: {
  projectId: string;
  sectionId: string;
  sectionTitle: string;
  /** Every note in the project, wherever it is currently filed. */
  notes: AssignableNoteRow[];
}) {
  const [open, setOpen] = useState(false);
  const filedHere = notes.filter((note) => note.sectionId === sectionId);

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => setOpen(true)}
        disabled={notes.length === 0}
      >
        {filedHere.length === 0
          ? "File notes"
          : `${filedHere.length} note${filedHere.length === 1 ? "" : "s"}`}
      </Button>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Notes for ${sectionTitle}`}
      >
        <p className="text-ui leading-7 text-muted">
          Your own notes, filed under the section they belong to. A note sits
          under one section at a time, so filing it here moves it off any section
          it is under now.
        </p>

        {notes.length === 0 ? (
          <p className="mt-4 text-ui leading-7 text-muted">
            You have not written any notes yet. Notes are made from the source
            reader, or on the Sources tab.
          </p>
        ) : (
          <ul className="mt-4 max-h-[50vh] space-y-0.5 overflow-y-auto">
            {notes.map((note) => (
              <NoteToggle
                key={note.id}
                projectId={projectId}
                sectionId={sectionId}
                note={note}
              />
            ))}
          </ul>
        )}

        <div className="mt-6 flex justify-end">
          <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
            Done
          </Button>
        </div>
      </Dialog>
    </>
  );
}
