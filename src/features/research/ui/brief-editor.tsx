"use client";

import { useState, useActionState, type ReactNode } from "react";
import {
  editBriefAction,
  type OutlineFormState,
} from "@/src/features/research/actions/outline";
import { BRIEF_TEXT_MAX_LENGTH } from "@/src/features/research/domain/limits";
import type { SectionBrief } from "@/src/features/research/domain/outline";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { Button } from "@/src/ui/button";
import { Textarea } from "@/src/ui/textarea";
import { useOpenUntilSaved } from "@/src/ui/hooks/use-open-until-saved";

// Correcting a brief by hand.
//
// Free — no provider, no meter — for the reason `artifact-editor.tsx` gives next
// door: regenerating rewrites every brief and spends a generation, while this
// fixes the sentence that is wrong. That trade is why `briefEditedAt` exists, and
// why a whole-outline regeneration preserves an edited brief by default.
//
// **A real form rather than the JSON box the artifact editor uses, and the reason
// is the difference between them.** That editor serves three artifacts with three
// different shapes, so a per-field form would have been three surfaces to keep in
// step with the model's schema. A brief has exactly one shape, so the fields can
// be named — and naming them is what lets this surface enforce the thing a JSON
// box cannot:
//
// - `purpose` and `avoid` are **not editable and not submitted**. They are
//   ADVICE-level template constants, and a student editing them into a claim
//   about their field would produce a sentence that never passed a citation
//   check. The action re-reads both from the stored brief regardless; this is the
//   half that means a student is never invited to try.
// - A literature point's `sourceIds` travel with it, read-only. They are what the
//   validator resolved, and a chip a student could retype is a citation they
//   could fabricate. Removing the point removes the claim; there is no way here
//   to keep a claim and change what supports it.

type DraftPoint = {
  text: string;
  sourceIds: string[];
};

function SourceNames({
  sourceIds,
  sources,
}: {
  sourceIds: string[];
  sources: Map<string, ClaimSourceLabel>;
}) {
  if (sourceIds.length === 0) {
    return (
      <span className="text-meta italic text-muted">
        No source — shown as your interpretation
      </span>
    );
  }

  return (
    <span className="flex flex-wrap gap-1.5">
      {sourceIds.map((id) => (
        <span
          key={id}
          className="inline-flex items-center rounded-full border border-border-stronger bg-surface-2 px-2 py-0.5 text-label font-semibold text-foreground"
        >
          {sources.get(id)?.label ?? "Unknown source"}
        </span>
      ))}
    </span>
  );
}

export function BriefEditor({
  projectId,
  sectionId,
  brief,
  sources,
  briefEdited,
  named = false,
  children,
}: {
  projectId: string;
  sectionId: string;
  /** Null when there is no brief yet — the editor is then not offered. */
  brief: SectionBrief | null;
  sources: Map<string, ClaimSourceLabel>;
  briefEdited: boolean;
  /** The brief already says which AI wrote it and that the student edited it. */
  named?: boolean;
  /** The rendered brief, shown when the editor is closed. */
  children: ReactNode;
}) {
  const [state, formAction, pending] = useActionState<OutlineFormState, FormData>(
    editBriefAction,
    {},
  );
  const [editing, setEditing] = useOpenUntilSaved(state);
  const [argument, setArgument] = useState(brief?.argument ?? "");
  const [points, setPoints] = useState<DraftPoint[]>(
    () =>
      brief?.literaturePoints.map((point) => ({
        text: point.text,
        sourceIds: point.sourceIds,
      })) ?? [],
  );

  if (!brief) {
    return <>{children}</>;
  }

  if (editing) {
    return (
      <form action={formAction} className="space-y-4">
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="sectionId" value={sectionId} />
        {/* Serialized here rather than as per-row inputs so the action parses one
            well-formed value, and so a removed row leaves nothing behind. */}
        <input
          type="hidden"
          name="literaturePoints"
          value={JSON.stringify(
            points.filter((point) => point.text.trim().length > 0),
          )}
        />

        {state.message ? (
          <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui text-warning">
            {state.message}
          </p>
        ) : null}

        <div className="space-y-2">
          <label
            htmlFor={`argument-${sectionId}`}
            className="block text-label font-medium text-faint"
          >
            The argument it has to land
          </label>
          <Textarea
            id={`argument-${sectionId}`}
            value={argument}
            onChange={(event) => setArgument(event.target.value)}
            rows={3}
            maxLength={BRIEF_TEXT_MAX_LENGTH}
            className="text-ui leading-7"
          />
          <input type="hidden" name="argument" value={argument} />
        </div>

        {points.length > 0 ? (
          <div className="space-y-2.5">
            <p className="text-label font-medium text-faint">
              What your sources contribute
            </p>

            <ul className="space-y-3">
              {points.map((point, index) => (
                <li key={index} className="space-y-1.5">
                  <Textarea
                    value={point.text}
                    aria-label={`Literature point ${index + 1}`}
                    onChange={(event) =>
                      setPoints((current) =>
                        current.map((entry, position) =>
                          position === index
                            ? { ...entry, text: event.target.value }
                            : entry,
                        ),
                      )
                    }
                    rows={2}
                    maxLength={BRIEF_TEXT_MAX_LENGTH}
                    className="text-ui leading-7"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SourceNames sourceIds={point.sourceIds} sources={sources} />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setPoints((current) =>
                          current.filter((_, position) => position !== index),
                        )
                      }
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              ))}
            </ul>

            {/* Said plainly, because it is the one thing this surface will not let
                a student do. A citation they could retype is a citation they
                could fabricate. */}
            <p className="text-meta leading-5 text-muted">
              The sources on each point are the ones the validator resolved, so
              they cannot be edited here. Remove a point to drop the claim.
            </p>
          </div>
        ) : null}

        <div className="flex flex-wrap gap-3">
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? "Saving..." : "Save correction"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setEditing(false)}
            disabled={pending}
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
          variant="ghost"
          size="sm"
          onClick={() => setEditing(true)}
        >
          Correct this brief
        </Button>
        {briefEdited ? (
          <span className="text-meta font-medium text-muted">
            {named
              ? "Kept when the whole outline is regenerated."
              : "Corrected by you — kept when the whole outline is regenerated."}
          </span>
        ) : null}
      </div>
    </div>
  );
}
