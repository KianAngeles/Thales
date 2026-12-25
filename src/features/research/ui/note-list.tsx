"use client";

import { useActionState, useId, useState } from "react";
import { ResearchNoteKind } from "@prisma/client";
import { PrivateDetailsNote } from "@/src/features/documents/ui/private-details-note";
import {
  deleteNoteAction,
  updateNoteAction,
  type NoteFormState,
} from "@/src/features/research/actions/notes";
import {
  NOTE_CONTENT_MAX_LENGTH,
  PAGE_REF_MAX_LENGTH,
} from "@/src/features/research/domain/limits";
import { NoteComposer } from "@/src/features/research/ui/note-composer";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";
import { Textarea } from "@/src/ui/textarea";
import { formatDisplayDate } from "@/src/ui/format/dates";
import { useOpenUntilSaved } from "@/src/ui/hooks/use-open-until-saved";

// Notes, listed and editable.
//
// One component for both places they appear: hanging off a source, and
// free-standing on the project. §5 asks for "create from selection, from the
// card, or free-standing", and a second list for the third case would drift
// from this one within a phase.
//
// Notes are what survive a term. A student rereads their own sentence about a
// paper far more often than they reread the paper, which is why they are
// editable at all — a note that can only be deleted and retyped is a note
// nobody corrects.

export type ResearchNoteRow = {
  id: string;
  kind: ResearchNoteKind;
  content: string;
  pageRef: string | null;
  createdAt: Date;
  sourceId: string | null;
  /** Shown only in the project-level list, where the source is not implied. */
  sourceTitle?: string | null;
};

const KIND_TONE: Record<
  ResearchNoteKind,
  "neutral" | "primary" | "success" | "warning"
> = {
  [ResearchNoteKind.QUOTE]: "primary",
  [ResearchNoteKind.PARAPHRASE]: "neutral",
  [ResearchNoteKind.IDEA]: "success",
  [ResearchNoteKind.GAP]: "warning",
  [ResearchNoteKind.QUESTION]: "warning",
};

const KIND_LABEL: Record<ResearchNoteKind, string> = {
  [ResearchNoteKind.QUOTE]: "Quote",
  [ResearchNoteKind.PARAPHRASE]: "Paraphrase",
  [ResearchNoteKind.IDEA]: "Idea",
  [ResearchNoteKind.GAP]: "Gap",
  [ResearchNoteKind.QUESTION]: "Question",
};

export function NoteList({
  projectId,
  sourceId,
  notes,
  heading = "Notes",
  emptyMessage,
  addOnOpen = false,
}: {
  projectId: string;
  /** Present on a source detail page; absent for the project-level list. */
  sourceId?: string;
  notes: ResearchNoteRow[];
  heading?: string;
  emptyMessage: string;
  addOnOpen?: boolean;
}) {
  const [composing, setComposing] = useState(addOnOpen);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-label font-medium text-faint">
          {heading}
        </h3>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setComposing(true)}
        >
          Add a note
        </Button>
      </div>

      {notes.length === 0 ? (
        <p className="text-ui leading-7 text-muted">{emptyMessage}</p>
      ) : (
        <ul className="space-y-3">
          {notes.map((note) => (
            <NoteRow key={note.id} projectId={projectId} note={note} />
          ))}
        </ul>
      )}

      <NoteComposer
        projectId={projectId}
        sourceId={sourceId}
        open={composing}
        onClose={() => setComposing(false)}
      />
    </div>
  );
}

function NoteRow({
  projectId,
  note,
}: {
  projectId: string;
  note: ResearchNoteRow;
}) {
  const [editState, editAction, saving] = useActionState<NoteFormState, FormData>(
    updateNoteAction,
    {},
  );
  const [deleteState, deleteAction, deleting] = useActionState<
    NoteFormState,
    FormData
  >(deleteNoteAction, {});

  const [editing, setEditing] = useOpenUntilSaved(editState);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [kind, setKind] = useState(note.kind);
  const privateNoteId = useId();

  const hidden = (
    <>
      <input type="hidden" name="noteId" value={note.id} />
      <input type="hidden" name="projectId" value={projectId} />
      {note.sourceId ? (
        <input type="hidden" name="sourceId" value={note.sourceId} />
      ) : null}
    </>
  );

  if (editing) {
    return (
      <li className="rounded-panel border border-border bg-surface p-[18px]">
        <form action={editAction} className="space-y-3">
          {hidden}
          <input type="hidden" name="kind" value={kind} />

          <div className="flex flex-wrap gap-2">
            {Object.values(ResearchNoteKind).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={kind === value}
                // A QUOTE still needs a source; the action refuses one without
                // it, so a note that has none cannot be relabelled into a
                // quote here either.
                disabled={value === ResearchNoteKind.QUOTE && !note.sourceId}
                onClick={() => setKind(value)}
                className={[
                  "rounded-full border px-3 py-1.5 text-meta font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  kind === value
                    ? "border-primary bg-primary text-on-primary"
                    : "border-border bg-surface text-muted hover:text-foreground",
                ].join(" ")}
              >
                {KIND_LABEL[value]}
              </button>
            ))}
          </div>

          <Textarea
            name="content"
            defaultValue={note.content}
            aria-label="Note"
            maxLength={NOTE_CONTENT_MAX_LENGTH}
            rows={5}
            required
            aria-describedby={privateNoteId}
          />
          <PrivateDetailsNote id={privateNoteId} />
          {editState.fieldErrors?.content ? (
            <p className="text-ui text-warning">{editState.fieldErrors.content}</p>
          ) : null}

          <Input
            name="pageRef"
            defaultValue={note.pageRef ?? ""}
            aria-label="Page reference"
            maxLength={PAGE_REF_MAX_LENGTH}
            placeholder="p. 12"
          />

          {editState.message ? (
            <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui text-warning">
              {editState.message}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-3">
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "Saving..." : "Save note"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setEditing(false)}
              disabled={saving}
            >
              Cancel
            </Button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className="space-y-2 rounded-panel border border-border bg-surface p-[18px]">
      <div className="flex flex-wrap items-center gap-2">
        <Badge size="sm" tone={KIND_TONE[note.kind]}>
          {KIND_LABEL[note.kind]}
        </Badge>
        {note.pageRef ? (
          <span className="text-meta font-medium text-muted">{note.pageRef}</span>
        ) : null}
        <span className="text-meta text-muted">
          {formatDisplayDate(note.createdAt)}
        </span>
        {note.sourceTitle ? (
          <span className="text-meta text-muted">· {note.sourceTitle}</span>
        ) : null}
      </div>

      <p
        className={[
          "text-ui leading-7 text-foreground",
          // A quotation is somebody else's words, and the border says so —
          // the distinction that stops a note becoming plagiarism three weeks
          // later.
          note.kind === ResearchNoteKind.QUOTE
            ? "border-l-2 border-border-stronger pl-3 italic"
            : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {note.content}
      </p>

      {deleteState.message ? (
        <p className="text-ui text-warning">{deleteState.message}</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setEditing(true)}
        >
          Edit
        </Button>

        {confirmingDelete ? (
          <form action={deleteAction} className="flex items-center gap-2">
            {hidden}
            <span className="text-meta text-muted">Delete this note?</span>
            <Button type="submit" variant="danger" size="sm" disabled={deleting}>
              {deleting ? "Deleting..." : "Delete"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setConfirmingDelete(false)}
            >
              Keep
            </Button>
          </form>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setConfirmingDelete(true)}
          >
            Delete
          </Button>
        )}
      </div>
    </li>
  );
}
