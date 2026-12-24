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
  PricedSubmitButton,
  usePricedAction,
} from "@/src/features/documents/ui/priced-form";
import {
  NoteAssignment,
  type AssignableNoteRow,
} from "@/src/features/research/ui/note-assignment";
import {
  SourceAssignment,
  type AssignableSourceRow,
} from "@/src/features/research/ui/source-assignment";
import { useUsage } from "@/src/features/usage/ui/usage-context";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { Card } from "@/src/ui/card";
import { Dialog } from "@/src/ui/dialog";
import { Input } from "@/src/ui/input";

// One row of the outline: a chapter, or one of its parts (piece 2a).
//
// A chapter holds no writing, so its row has no source or note assignment;
// its brief is the one its parts draft with. A part's row has both. The move
// buttons get their orders precomputed (`moveChapter` / `movePart` in
// domain/outline-tree.ts): a chapter moves with its whole block and a part
// only within its chapter, so no button can split a chapter from its parts.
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
  up,
  down,
  moveLabel,
}: {
  projectId: string;
  /** The whole order after moving up, or null when it cannot move up. */
  up: string[] | null;
  down: string[] | null;
  /** Names the row in the button labels: "Move <moveLabel> up". */
  moveLabel: string;
}) {
  const [state, formAction, pending] = useActionState<OutlineFormState, FormData>(
    reorderSectionsAction,
    {},
  );

  return (
    <div className="flex shrink-0 items-center gap-1">
      {([
        ["up", up],
        ["down", down],
      ] as const).map(([direction, order]) => (
        <form key={direction} action={formAction}>
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="orderedIds" value={order?.join(",") ?? ""} />
          <Button
            type="submit"
            variant="ghost"
            size="sm"
            // Named, so a screen reader hears which row moves where rather than
            // "button, button".
            aria-label={`Move ${moveLabel} ${direction}`}
            disabled={pending || order === null}
            className="size-9 px-0"
          >
            <ArrowIcon direction={direction} />
          </Button>
        </form>
      ))}
      {state.message ? (
        <span role="alert" className="text-meta text-warning">{state.message}</span>
      ) : null}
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
  kind = "part",
  label = section.title,
  number,
  moveUp,
  moveDown,
  moveLabel = label,
  deleteSummary,
  sources,
  notes,
  hasBrief,
  briefEdited,
  hasSynthesis,
  briefPrice,
  children,
}: {
  projectId: string;
  section: {
    id: string;
    title: string;
    order: number;
    wordTarget: number | null;
    /** A chapter's are its parts' assignments, which its brief grounds on. */
    sourceIds: string[];
  };
  /** A chapter holds no writing: no source or note assignment on its row. */
  kind?: "chapter" | "part";
  /** What the row is called on screen ("Opening" for a chapter's opening). */
  label?: string;
  /** The row's number badge: "2" for a chapter, "2.3" for a part. */
  number: string;
  moveUp: string[] | null;
  moveDown: string[] | null;
  moveLabel?: string;
  /** For a chapter: how many parts its delete takes, and how many hold writing. */
  deleteSummary?: { parts: number; withWriting: number };
  sources: AssignableSourceRow[];
  /** Every note in the project, wherever it is filed — a note moves, not copies. */
  notes: AssignableNoteRow[];
  hasBrief: boolean;
  briefEdited: boolean;
  /** Whether the project has a synthesis, without which every brief is structural. */
  hasSynthesis: boolean;
  /** The most this one brief can cost, or null when the Outline tab isn't open. */
  briefPrice: number | null;
  /** The brief, rendered on the server. */
  children: ReactNode;
}) {
  const [renaming, setRenaming] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const [deleteState, deleteAction, deleting] = useActionState<
    OutlineFormState,
    FormData
  >(deleteSectionAction, {});
  const regeneration = usePricedAction(regenerateBriefAction, { brief: briefPrice }, "brief");
  const { usage } = useUsage();

  const chapter = kind === "chapter";
  const unsupported = !chapter && section.sourceIds.length === 0;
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
            {number}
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
                {chapter ? (
                  <h3 id={`chapter-${section.id}`} className="text-wrap-balance text-reading font-semibold leading-tight text-foreground">
                    {label}
                  </h3>
                ) : (
                  <h4 className="text-wrap-balance text-reading leading-tight text-foreground">
                    {label}
                  </h4>
                )}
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
              {chapter ? null : (
                <>
                  <span aria-hidden className="text-muted/50">
                    ·
                  </span>
                  <SourceAssignment
                    projectId={projectId}
                    sectionId={section.id}
                    sectionTitle={moveLabel}
                    sources={sources}
                    assignedIds={section.sourceIds}
                  />
                  <span aria-hidden className="text-muted/50">
                    ·
                  </span>
                  <NoteAssignment
                    projectId={projectId}
                    sectionId={section.id}
                    sectionTitle={moveLabel}
                    notes={notes}
                  />
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <OrderControls
            projectId={projectId}
            up={moveUp}
            down={moveDown}
            moveLabel={chapter ? `chapter ${label}` : moveLabel}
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
            aria-label={`Delete ${chapter ? "chapter" : "part"} ${moveLabel}`}
            onClick={() => setConfirmingDelete(true)}
          >
            Delete
          </Button>
        </div>
      </div>

      {deleteState.message ? (
        <p className="text-meta leading-5 text-warning">{deleteState.message}</p>
      ) : null}
      {regeneration.message ? (
        <p className="rounded-panel border border-warning/45 px-4 py-2.5 text-ui leading-6 text-warning">
          {regeneration.message}
        </p>
      ) : null}

      {children}

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
        <form action={regeneration.formAction}>
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="sectionId" value={section.id} />
          <input type="hidden" name="quotedCredits" value={regeneration.price ?? ""} />
          <PricedSubmitButton
            form={regeneration}
            label={hasBrief ? "Regenerate this brief" : "Write this brief"}
            pendingLabel="Writing"
            variant="secondary"
            size="sm"
            creditsLeft={usage?.remainingCredits}
          />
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
        title={
          chapter && deleteSummary
            ? `Delete "${label}" and its ${deleteSummary.parts} part${deleteSummary.parts === 1 ? "" : "s"}?`
            : `Delete ${moveLabel}?`
        }
      >
        {chapter && deleteSummary && deleteSummary.withWriting > 0 ? (
          <p className="mb-3 rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
            {`${deleteSummary.withWriting} of them have your writing. This can't be undone.`}
          </p>
        ) : null}
        <p className="text-ui leading-7 text-muted">
          {chapter
            ? "The chapter, its brief and its parts go. Sources stay in your library — only their assignment to these parts is removed."
            : "The part and its brief go. Sources stay in your library — only the assignment to this part is removed."}
        </p>
        {/* The promise ResearchNote.sectionId being SetNull actually keeps, and
            the migration test asserts. Stated here because a student deciding
            whether to delete needs to know their own writing survives. */}
        <p className="mt-3 rounded-panel border border-border bg-surface px-4 py-3 text-ui leading-6 text-muted">
          Any notes you filed under {chapter ? "these parts" : "this part"} are
          kept. They return to the project&apos;s note list.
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
            {chapter ? "Delete chapter" : "Delete part"}
          </Button>
        </form>
      </Dialog>
    </Card>
  );
}
