"use client";

import { useActionState, useId, useState } from "react";
import { ResearchNoteKind } from "@prisma/client";
import { PrivateDetailsNote } from "@/src/features/documents/ui/private-details-note";
import {
  createNoteAction,
  type NoteFormState,
} from "@/src/features/research/actions/notes";
import {
  NOTE_CONTENT_MAX_LENGTH,
  PAGE_REF_MAX_LENGTH,
} from "@/src/features/research/domain/limits";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Input } from "@/src/ui/input";
import { Textarea } from "@/src/ui/textarea";

// Writing a note, whether it started as a highlight or as a blank box.
//
// The kind defaults to QUOTE when the text came from a selection and IDEA when
// it did not, because that is what it almost always is in each case — and a
// QUOTE is the one kind that cannot be saved without a source, so guessing
// wrong in that direction is the safe way round: the student sees the
// requirement rather than silently losing the attribution.

const KIND_LABELS: Record<ResearchNoteKind, string> = {
  [ResearchNoteKind.QUOTE]: "Quote",
  [ResearchNoteKind.PARAPHRASE]: "Paraphrase",
  [ResearchNoteKind.IDEA]: "Idea",
  [ResearchNoteKind.GAP]: "Gap",
  [ResearchNoteKind.QUESTION]: "Question",
};

export function NoteComposer({
  projectId,
  sourceId,
  open,
  quote,
  onClose,
}: {
  projectId: string;
  /** Present on the source detail page; absent for a project-level note. */
  sourceId?: string;
  open: boolean;
  /** Text carried in from a selection, if any. */
  quote?: string;
  onClose: () => void;
}) {
  const [state, formAction, pending] = useActionState<NoteFormState, FormData>(
    createNoteAction,
    {},
  );

  const privateNoteId = useId();
  const [kind, setKind] = useState<ResearchNoteKind>(
    quote ? ResearchNoteKind.QUOTE : ResearchNoteKind.IDEA,
  );
  const [content, setContent] = useState(quote ?? "");
  const [seenState, setSeenState] = useState(state);
  const [seenQuote, setSeenQuote] = useState(quote);

  // A new selection reseeds the box. Adjusted during render rather than from
  // an effect, the way useOpenUntilSaved does it.
  if (quote !== seenQuote) {
    setSeenQuote(quote);
    setContent(quote ?? "");
    setKind(quote ? ResearchNoteKind.QUOTE : ResearchNoteKind.IDEA);
  }

  if (state !== seenState) {
    setSeenState(state);

    if (state.saved) {
      setContent("");
      onClose();
    }
  }

  const quoteWithoutSource = kind === ResearchNoteKind.QUOTE && !sourceId;

  return (
    <Dialog open={open} onClose={onClose} title="Save a note" size="lg">
      <form action={formAction} className="space-y-4">
        <input type="hidden" name="projectId" value={projectId} />
        {sourceId ? (
          <input type="hidden" name="sourceId" value={sourceId} />
        ) : null}
        <input type="hidden" name="kind" value={kind} />

        <div className="flex flex-wrap gap-2">
          {Object.values(ResearchNoteKind).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
              className={[
                "rounded-full border px-3 py-1.5 text-meta font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                kind === value
                  ? "border-primary bg-primary text-on-primary"
                  : "border-border bg-surface text-muted hover:text-foreground",
              ].join(" ")}
            >
              {KIND_LABELS[value]}
            </button>
          ))}
        </div>

        <label className="block space-y-2">
          <span className="text-label font-medium text-faint">
            The note
          </span>
          <Textarea
            name="content"
            value={content}
            onChange={(event) => setContent(event.target.value)}
            maxLength={NOTE_CONTENT_MAX_LENGTH}
            rows={6}
            required
            aria-describedby={privateNoteId}
          />
          {state.fieldErrors?.content ? (
            <span className="text-ui text-warning">{state.fieldErrors.content}</span>
          ) : null}
        </label>

        <PrivateDetailsNote id={privateNoteId} />

        <label className="block space-y-2">
          <span className="text-label font-medium text-faint">
            Page
          </span>
          <Input
            name="pageRef"
            maxLength={PAGE_REF_MAX_LENGTH}
            placeholder="p. 12 — leave blank if you are not sure"
          />
        </label>

        {quoteWithoutSource ? (
          <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
            A quote has to say which source it came from. Open the source and
            save it from there, or change this to an idea.
          </p>
        ) : null}

        {state.message ? (
          <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui text-warning">
            {state.message}
          </p>
        ) : null}

        {state.fieldErrors?.sourceId ? (
          <p className="text-ui text-warning">{state.fieldErrors.sourceId}</p>
        ) : null}

        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending || quoteWithoutSource}>
            {pending ? "Saving..." : "Save note"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
