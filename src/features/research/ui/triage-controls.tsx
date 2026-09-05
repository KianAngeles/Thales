"use client";

import { useActionState, useState } from "react";
import { ResearchSourceState } from "@prisma/client";
import {
  setSourceTriageAction,
  type SourceFormState,
} from "@/src/features/research/actions/sources";
import { EXCLUSION_REASON_MAX_LENGTH } from "@/src/features/research/domain/limits";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";

// Where a source sits in the reading, and how useful it turned out.
//
// Excluding asks for a reason, and the form will not submit without one. That
// is not validation theatre: an adviser asks "why isn't X in your review", and
// the honest answer three months later is one the student wrote down at the
// moment they decided. The server enforces it too — this only means the
// student finds out before the round trip rather than after it.

const STATE_LABELS: Record<ResearchSourceState, string> = {
  [ResearchSourceState.TO_READ]: "To read",
  [ResearchSourceState.READING]: "Reading",
  [ResearchSourceState.READ]: "Read",
  [ResearchSourceState.EXCLUDED]: "Excluded",
};

const RELEVANCE_LABELS = ["Not relevant", "Background", "Relevant", "Central"];

export function TriageControls({
  sourceId,
  state,
  relevance,
  exclusionReason,
}: {
  sourceId: string;
  state: ResearchSourceState;
  relevance: number | null;
  exclusionReason: string | null;
}) {
  const [formState, formAction, pending] = useActionState<
    SourceFormState,
    FormData
  >(setSourceTriageAction, {});

  const [nextState, setNextState] = useState<ResearchSourceState>(state);
  const [reason, setReason] = useState(exclusionReason ?? "");
  const [nextRelevance, setNextRelevance] = useState<number | null>(relevance);

  const excluding = nextState === ResearchSourceState.EXCLUDED;
  const reasonMissing = excluding && reason.trim().length === 0;

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="sourceId" value={sourceId} />
      <input type="hidden" name="state" value={nextState} />
      <input
        type="hidden"
        name="relevance"
        value={nextRelevance === null ? "" : String(nextRelevance)}
      />
      <input type="hidden" name="exclusionReason" value={reason} />

      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
          Triage
        </legend>
        <div className="flex flex-wrap gap-2">
          {Object.values(ResearchSourceState).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={nextState === value}
              onClick={() => setNextState(value)}
              className={[
                "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                nextState === value
                  ? "border-primary bg-primary text-on-primary"
                  : "border-border bg-surface text-muted hover:text-foreground",
              ].join(" ")}
            >
              {STATE_LABELS[value]}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
          Relevance
        </legend>
        <div className="flex flex-wrap gap-2">
          {RELEVANCE_LABELS.map((label, value) => (
            <button
              key={label}
              type="button"
              aria-pressed={nextRelevance === value}
              // Pressing the current rating clears it: a student who rated by
              // accident should not have to pick a different wrong answer.
              onClick={() =>
                setNextRelevance(nextRelevance === value ? null : value)
              }
              className={[
                "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                nextRelevance === value
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border bg-surface text-muted hover:text-foreground",
              ].join(" ")}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>

      {excluding ? (
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
            Why is it excluded?
          </span>
          <Input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={EXCLUSION_REASON_MAX_LENGTH}
            placeholder="Population is primary school, not secondary."
            aria-invalid={reasonMissing}
          />
          <span className="text-xs leading-5 text-muted">
            Advisers ask why a paper is not in the review. This is where the
            answer lives.
          </span>
        </label>
      ) : null}

      {formState.message ? (
        <p className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {formState.message}
        </p>
      ) : null}

      {formState.fieldErrors?.exclusionReason ? (
        <p className="text-sm text-error">
          {formState.fieldErrors.exclusionReason}
        </p>
      ) : null}

      <Button type="submit" size="sm" disabled={pending || reasonMissing}>
        {pending ? "Saving..." : "Save triage"}
      </Button>

      {reasonMissing ? (
        <p className="text-sm text-muted">
          Give a reason before excluding this source.
        </p>
      ) : null}
    </form>
  );
}
