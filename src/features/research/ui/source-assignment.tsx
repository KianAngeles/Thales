"use client";

import { useActionState, useState } from "react";
import {
  assignSourceAction,
  type OutlineFormState,
} from "@/src/features/research/actions/outline";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";

// Assigning sources to a section.
//
// A dialog with checkboxes rather than drag-and-drop. The roadmap's wording is
// "by drag or menu", and the menu is the half that works: dragging a source onto
// a section is unusable from a keyboard without a parallel key interface,
// invisible to a screen reader without live announcements, and awkward on a phone
// inside a scrolling list — which is where a student assigning forty papers
// actually is. The same reasoning `source-order-controls.tsx` records for its
// two buttons.
//
// One submit per toggle, deliberately. A batch form would need its own diffing
// and would report one failure for several changes; a per-source submit means a
// refused assignment names the source it refused.

export type AssignableSourceRow = {
  id: string;
  label: string;
  /** Whether this source can enter a synthesis — shown, never enforced here. */
  qualifies: boolean;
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

function AssignmentToggle({
  projectId,
  sectionId,
  source,
  assigned,
}: {
  projectId: string;
  sectionId: string;
  source: AssignableSourceRow;
  assigned: boolean;
}) {
  const [state, formAction, pending] = useActionState<OutlineFormState, FormData>(
    assignSourceAction,
    {},
  );

  return (
    <li className="space-y-1">
      <form action={formAction}>
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="sectionId" value={sectionId} />
        <input type="hidden" name="sourceId" value={source.id} />
        {/* The state being moved *to*, so the server is never asked to infer it
            from what it thinks is current. A double-submit therefore lands on
            the same value rather than toggling twice. */}
        <input
          type="hidden"
          name="assigned"
          value={assigned ? "off" : "on"}
        />
        <button
          type="submit"
          disabled={pending}
          aria-pressed={assigned}
          className="flex w-full items-start gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-surface-strong/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-55"
        >
          <span
            aria-hidden
            className={[
              "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
              assigned
                ? "border-primary bg-primary text-on-primary"
                : "border-border bg-surface text-transparent",
            ].join(" ")}
          >
            <CheckIcon />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm leading-6 text-foreground">
              {source.label}
            </span>
            {!source.qualifies ? (
              // Said rather than hidden: a student may legitimately plan around
              // a source they have not finished reading, and a control that
              // disappeared would read as the source having been lost.
              <span className="block text-xs leading-5 text-muted">
                Not read in full yet, so it will not enter a synthesis.
              </span>
            ) : null}
          </span>
        </button>
      </form>

      {state.message ? (
        <p className="px-2 text-xs leading-5 text-warning">{state.message}</p>
      ) : null}
    </li>
  );
}

export function SourceAssignment({
  projectId,
  sectionId,
  sectionTitle,
  sources,
  assignedIds,
}: {
  projectId: string;
  sectionId: string;
  sectionTitle: string;
  sources: AssignableSourceRow[];
  assignedIds: string[];
}) {
  const [open, setOpen] = useState(false);
  const assigned = new Set(assignedIds);

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => setOpen(true)}
        disabled={sources.length === 0}
      >
        {assignedIds.length === 0
          ? "Assign sources"
          : `${assignedIds.length} source${assignedIds.length === 1 ? "" : "s"}`}
      </Button>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Sources for ${sectionTitle}`}
      >
        <p className="text-sm leading-7 text-muted">
          Which of your sources bear on this section. This is a plan, not a
          citation — nothing here says the source has been cited, only that you
          intend it to support this part of the paper.
        </p>
        {/* #108. Assignment reads as scoping the brief, and it does not: brief
            generation is one PROJECT-grounded call over the whole pack, so an
            Introduction with three sources assigned gets a brief that can cite
            all eleven. Said here, where the control is, until R5 decides
            whether section drafts ground on their assignment. */}
        {/* Says only what assignment does not do. What a brief *does* draw on
            varies — no sources at all before a synthesis exists, and a capped
            pack above MAX_SYNTHESIS_SOURCES — and the brief states its own
            grounding, so this claims neither. */}
        <p className="mt-3 text-sm leading-7 text-muted">
          It drives the coverage flags on this tab. It does not choose which
          sources this section&apos;s brief draws on: briefs are written for the
          whole outline at once, not from each section&apos;s assigned sources.
        </p>

        {sources.length === 0 ? (
          <p className="mt-4 text-sm leading-7 text-muted">
            You have not added any sources yet.
          </p>
        ) : (
          <ul className="mt-4 max-h-[50vh] space-y-0.5 overflow-y-auto">
            {sources.map((source) => (
              <AssignmentToggle
                key={source.id}
                projectId={projectId}
                sectionId={sectionId}
                source={source}
                assigned={assigned.has(source.id)}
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
