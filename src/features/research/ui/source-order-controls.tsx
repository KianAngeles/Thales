"use client";

import { useActionState } from "react";
import {
  reorderSourcesAction,
  type SourceFormState,
} from "@/src/features/research/actions/sources";

// Moving a source up or down the list.
//
// Buttons rather than drag-and-drop, and not as a placeholder for it. Dragging
// is unusable from a keyboard without a parallel key interface, invisible to a
// screen reader without live announcements, and awkward on a phone inside a
// scrolling list — which is where a student triaging forty papers actually is.
// Two buttons are the whole feature, reachable by every input device, and the
// list is ordered by the student's judgement rather than by pixel precision.
//
// The action takes the full order so the server can renumber from zero. Since
// the unique position index is checked after each statement, a swap would still
// collide inside a transaction. The server first parks every source below zero,
// then writes its final position, with both passes in one atomic batch.

function ArrowIcon({ direction }: { direction: "up" | "down" }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="size-4">
      <path
        d={direction === "up" ? "M12 19V5m0 0-6 6m6-6 6 6" : "M12 5v14m0 0 6-6m-6 6-6-6"}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SourceOrderControls({
  projectId,
  orderedIds,
  sourceId,
  title,
}: {
  projectId: string;
  /** Every source in the list, in its current order. */
  orderedIds: string[];
  sourceId: string;
  /** Named in the button label, so a screen reader hears which row moves. */
  title: string;
}) {
  const [state, formAction, pending] = useActionState<SourceFormState, FormData>(
    reorderSourcesAction,
    {},
  );

  const index = orderedIds.indexOf(sourceId);

  function swappedWith(offset: number) {
    const next = [...orderedIds];
    const target = index + offset;

    [next[index], next[target]] = [next[target], next[index]];

    return next.join(",");
  }

  const canMoveUp = index > 0;
  const canMoveDown = index >= 0 && index < orderedIds.length - 1;

  if (!canMoveUp && !canMoveDown) {
    return null;
  }

  return (
    <form action={formAction} className="flex flex-wrap items-center gap-1">
      <input type="hidden" name="projectId" value={projectId} />

      <button
        type="submit"
        name="orderedIds"
        value={canMoveUp ? swappedWith(-1) : ""}
        disabled={!canMoveUp || pending}
        aria-label={`Move “${title}” up`}
        className="rounded-full border border-border p-1.5 text-muted transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowIcon direction="up" />
      </button>

      <button
        type="submit"
        name="orderedIds"
        value={canMoveDown ? swappedWith(1) : ""}
        disabled={!canMoveDown || pending}
        aria-label={`Move “${title}” down`}
        className="rounded-full border border-border p-1.5 text-muted transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowIcon direction="down" />
      </button>

      {state.message ? <p role="alert" className="basis-full text-meta leading-5 text-warning">{state.message}</p> : null}
    </form>
  );
}
