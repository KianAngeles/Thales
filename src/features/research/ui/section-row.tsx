"use client";

import { useActionState, useState, type ReactNode } from "react";
import {
  deleteSectionAction,
  regenerateBriefAction,
  renameSectionAction,
  reorderSectionsAction,
  setWordTargetAction,
  type OutlineFormState,
} from "@/src/features/research/actions/outline";
import {
  MAX_SECTION_WORD_TARGET,
  MAX_SYNTHESIS_SOURCES,
} from "@/src/features/research/domain/limits";
import {
  NoteAssignment,
  type AssignableNoteRow,
} from "@/src/features/research/ui/note-assignment";
import {
  SourceAssignment,
  type AssignableSourceRow,
} from "@/src/features/research/ui/source-assignment";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { Card } from "@/src/ui/card";
import { Dialog } from "@/src/ui/dialog";
import { Input } from "@/src/ui/input";
import { Spinner } from "@/src/ui/spinner";

// One section of the outline.
//
// Reordering is two buttons rather than drag-and-drop, for the reasons
// `source-order-controls.tsx` already records: reachable from every input device,
// announceable to a screen reader, and usable on a phone. The action takes the
// **whole order** rather than a swap, because `order` is unique per project and
// the server renumbers in one batched transaction.
//
// The brief itself is rendered by the server and passed in as `children`. It is
// read far more often than it is edited, and the client bundle has no reason to
// carry the markup for it — the same split `question-coach.tsx` makes for the
// saved question.

function ArrowIcon({ direction }: { direction: "up" | "down" }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="size-4">
      <path
        d={
          direction === "up"
            ? "M12 19V5m0 0-6 6m6-6 6 6"
            : "M12 5v14m0 0 6-6m-6 6-6-6"
        }
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function OrderControls({
  projectId,
  orderedIds,
  sectionId,
  title,
}: {
  projectId: string;
  orderedIds: string[];
  sectionId: string;
  title: string;
}) {
  const [, formAction, pending] = useActionState<OutlineFormState, FormData>(
    reorderSectionsAction,
    {},
  );

  const index = orderedIds.indexOf(sectionId);

  function swappedWith(offset: number) {
    const next = [...orderedIds];
    const target = index + offset;

    if (index < 0 || target < 0 || target >= next.length) {
      return null;
    }

    [next[index], next[target]] = [next[target], next[index]];

    return next.join(",");
  }

  const up = swappedWith(-1);
  const down = swappedWith(1);

  return (
    <div className="flex shrink-0 items-center gap-1">
      {([
        ["up", up],
        ["down", down],
      ] as const).map(([direction, order]) => (
        <form key={direction} action={formAction}>
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="orderedIds" value={order ?? ""} />
          <Button
            type="submit"
            variant="ghost"
            size="sm"
            // Named, so a screen reader hears which row moves where rather than
            // "button, button".
            aria-label={`Move ${title} ${direction}`}
            disabled={pending || order === null}
            className="size-9 px-0"
          >
            <ArrowIcon direction={direction} />
          </Button>
        </form>
      ))}
    </div>
  );
}

function RenameForm({
  projectId,
  sectionId,
  title,
  onDone,
}: {
  projectId: string;
  sectionId: string;
  title: string;
  onDone: () => void;
}) {
  const [state, formAction, pending] = useActionState<OutlineFormState, FormData>(
    renameSectionAction,
    {},
  );

  return (
    <form
      action={formAction}
      className="flex flex-wrap items-center gap-2"
      onSubmit={() => onDone()}
    >
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="sectionId" value={sectionId} />
      <Input
        name="title"
        defaultValue={title}
        aria-label="Section title"
        className="h-10 max-w-sm flex-1"
        autoFocus
      />
      <Button type="submit" size="sm" disabled={pending}>
        Save
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={onDone}>
        Cancel
      </Button>
      {state.message ? (
        <p className="w-full text-meta leading-5 text-warning">{state.message}</p>
      ) : null}
    </form>
  );
}

function WordTargetForm({
  projectId,
  sectionId,
  wordTarget,
}: {
  projectId: string;
  sectionId: string;
  wordTarget: number | null;
}) {
  const [state, formAction, pending] = useActionState<OutlineFormState, FormData>(
    setWordTargetAction,
    {},
  );

  return (
    <form action={formAction} className="flex items-center gap-1.5">
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="sectionId" value={sectionId} />
      <Input
        name="wordTarget"
        type="number"
        min={1}
        max={MAX_SECTION_WORD_TARGET}
        defaultValue={wordTarget ?? ""}
        aria-label="Word target"
        className="h-9 w-24"
      />
      <Button type="submit" variant="ghost" size="sm" disabled={pending}>
        {pending ? "Saving" : "Set"}
      </Button>
      {state.message ? (
        <span className="text-meta text-warning">{state.message}</span>
      ) : null}
    </form>
  );
}

/**
 * What "Write/Regenerate this brief" will ground on, in the order the run
 * decides it (`genericReason` in `server/outline.ts`): no synthesis first,
 * then no qualifying assigned source. `qualifies` is the same tier rule the
 * section pack applies, so the count here is the count the run will send.
 */
function singleBriefGrounding({
  assignedIds,
  sources,
  hasSynthesis,
}: {
  assignedIds: string[];
  sources: AssignableSourceRow[];
  hasSynthesis: boolean;
}): { structural: boolean; text: string } {
  if (!hasSynthesis) {
    return {
      structural: true,
      text: "You have not synthesised your sources yet, so this brief will describe the section's shape only.",
    };
  }

  if (assignedIds.length === 0) {
    return {
      structural: true,
      text: "No sources are assigned to this section, so this brief will describe its shape only, with nothing from your literature. Assign sources first to have them drawn in.",
    };
  }

  const assigned = new Set(assignedIds);
  const usable = sources.filter(
    (source) => assigned.has(source.id) && source.qualifies,
  ).length;

  if (usable === 0) {
    return {
      structural: true,
      text: "None of the sources assigned here is read in full yet, so this brief will describe the section's shape only.",
    };
  }

  // The section pack applies the project pack's cap, earliest sources first,
  // so a count past it would promise sources the run will not send.
  if (usable > MAX_SYNTHESIS_SOURCES) {
    return {
      structural: false,
      text: `Drawn only from the first ${MAX_SYNTHESIS_SOURCES} of the ${usable} sources assigned here, in your source order: one brief reads at most ${MAX_SYNTHESIS_SOURCES}. Reorder your sources to change which.`,
    };
  }

  return {
    structural: false,
    text: `Drawn only from the ${usable} source${usable === 1 ? "" : "s"} assigned here.`,
  };
}

export function SectionRow({
  projectId,
  section,
  orderedIds,
  sources,
  notes,
  hasBrief,
  briefEdited,
  hasSynthesis,
  children,
}: {
  projectId: string;
  section: {
    id: string;
    title: string;
    order: number;
    wordTarget: number | null;
    sourceIds: string[];
  };
  orderedIds: string[];
  sources: AssignableSourceRow[];
  /** Every note in the project, wherever it is filed — a note moves, not copies. */
  notes: AssignableNoteRow[];
  hasBrief: boolean;
  briefEdited: boolean;
  /** Whether the project has a synthesis, without which every brief is structural. */
  hasSynthesis: boolean;
  /** The brief, rendered on the server. */
  children: ReactNode;
}) {
  const [renaming, setRenaming] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const [deleteState, deleteAction, deleting] = useActionState<
    OutlineFormState,
    FormData
  >(deleteSectionAction, {});
  const [regenState, regenAction, regenerating] = useActionState<
    OutlineFormState,
    FormData
  >(regenerateBriefAction, {});

  const unsupported = section.sourceIds.length === 0;
  const grounding = singleBriefGrounding({
    assignedIds: section.sourceIds,
    sources,
    hasSynthesis,
  });

  return (
    <Card tone="quiet" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-3">
          <span
            aria-hidden
            className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-2 text-meta font-semibold text-foreground"
          >
            {section.order + 1}
          </span>

          <div className="min-w-0 flex-1 space-y-2">
            {renaming ? (
              <RenameForm
                projectId={projectId}
                sectionId={section.id}
                title={section.title}
                onDone={() => setRenaming(false)}
              />
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-wrap-balance text-reading leading-tight text-foreground">
                  {section.title}
                </h4>
                {unsupported ? (
                  <Badge size="sm" tone="warning">
                    No sources
                  </Badge>
                ) : null}
                {briefEdited ? (
                  <Badge size="sm" tone="neutral">
                    Edited by you
                  </Badge>
                ) : null}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-meta text-muted">
              <WordTargetForm
                projectId={projectId}
                sectionId={section.id}
                wordTarget={section.wordTarget}
              />
              <span aria-hidden className="text-muted/50">
                ·
              </span>
              <SourceAssignment
                projectId={projectId}
                sectionId={section.id}
                sectionTitle={section.title}
                sources={sources}
                assignedIds={section.sourceIds}
              />
              <span aria-hidden className="text-muted/50">
                ·
              </span>
              <NoteAssignment
                projectId={projectId}
                sectionId={section.id}
                sectionTitle={section.title}
                notes={notes}
              />
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <OrderControls
            projectId={projectId}
            orderedIds={orderedIds}
            sectionId={section.id}
            title={section.title}
          />
          {!renaming ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setRenaming(true)}
            >
              Rename
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setConfirmingDelete(true)}
          >
            Delete
          </Button>
        </div>
      </div>

      {deleteState.message ? (
        <p className="text-meta leading-5 text-warning">{deleteState.message}</p>
      ) : null}
      {regenState.message ? (
        <p className="rounded-panel border border-warning/45 px-4 py-2.5 text-ui leading-6 text-warning">
          {regenState.message}
        </p>
      ) : null}

      {children}

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
        <form action={regenAction}>
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="sectionId" value={section.id} />
          <Button type="submit" variant="secondary" size="sm" disabled={regenerating}>
            {regenerating ? <Spinner className="size-4 animate-spin" /> : null}
            {regenerating
              ? "Writing"
              : hasBrief
                ? "Regenerate this brief"
                : "Write this brief"}
          </Button>
        </form>
        {/* #108: this button grounds only on the sources assigned here, so
            what it will draw on is said before it spends anything, including
            when that is nothing at all. */}
        <span
          className={`text-meta leading-5 ${grounding.structural ? "text-warning" : "text-muted"}`}
        >
          {grounding.text}
          {briefEdited ? " This replaces your edit." : ""}
        </span>
      </div>

      <Dialog
        open={confirmingDelete}
        onClose={() => setConfirmingDelete(false)}
        title={`Delete ${section.title}?`}
      >
        <p className="text-ui leading-7 text-muted">
          The section and its brief go. Sources stay in your library — only the
          assignment to this section is removed.
        </p>
        {/* The promise ResearchNote.sectionId being SetNull actually keeps, and
            the migration test asserts. Stated here because a student deciding
            whether to delete needs to know their own writing survives. */}
        <p className="mt-3 rounded-panel border border-border bg-surface px-4 py-3 text-ui leading-6 text-muted">
          Any notes you filed under this section are kept. They return to the
          project&apos;s note list.
        </p>

        <form
          action={deleteAction}
          className="mt-6 flex justify-end gap-3"
          onSubmit={() => setConfirmingDelete(false)}
        >
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="sectionId" value={section.id} />
          <Button
            type="button"
            variant="secondary"
            onClick={() => setConfirmingDelete(false)}
          >
            Keep it
          </Button>
          <Button type="submit" variant="danger" disabled={deleting}>
            Delete section
          </Button>
        </form>
      </Dialog>
    </Card>
  );
}
