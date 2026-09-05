"use client";

import { useState } from "react";
import { ResearchNoteKind } from "@prisma/client";
import { NoteComposer } from "@/src/features/research/ui/note-composer";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { formatDisplayDate } from "@/src/ui/format/dates";

// The notes kept against one source.
//
// Notes are what survive a term. A student rereads their own sentence about a
// paper far more often than they reread the paper, so the quotation, the page
// and the kind are all shown rather than folded away.

export type SourceNote = {
  id: string;
  kind: ResearchNoteKind;
  content: string;
  pageRef: string | null;
  createdAt: Date;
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

export function SourceNotes({
  projectId,
  sourceId,
  notes,
}: {
  projectId: string;
  sourceId: string;
  notes: SourceNote[];
}) {
  const [composing, setComposing] = useState(false);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
          Notes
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
        <p className="text-sm leading-7 text-muted">
          Nothing yet. Select text in the PDF and choose “Save as note”, or
          write one here.
        </p>
      ) : (
        <ul className="space-y-3">
          {notes.map((note) => (
            <li
              key={note.id}
              className="space-y-2 rounded-2xl border border-border bg-surface/70 p-[18px]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge size="sm" tone={KIND_TONE[note.kind]}>
                  {KIND_LABEL[note.kind]}
                </Badge>
                {note.pageRef ? (
                  <span className="text-xs font-medium text-muted">
                    {note.pageRef}
                  </span>
                ) : null}
                <span className="text-xs text-muted">
                  {formatDisplayDate(note.createdAt)}
                </span>
              </div>

              <p
                className={[
                  "text-sm leading-7 text-foreground",
                  // A quotation is somebody else's words, and the border says
                  // so — the distinction that stops a note becoming
                  // plagiarism three weeks later.
                  note.kind === ResearchNoteKind.QUOTE
                    ? "border-l-2 border-primary/40 pl-3 italic"
                    : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                {note.content}
              </p>
            </li>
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
