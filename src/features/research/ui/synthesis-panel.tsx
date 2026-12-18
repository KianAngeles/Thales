"use client";

import { useActionState, useState, type ReactNode } from "react";
import {
  generateSynthesisAction,
  type SynthesisFormState,
} from "@/src/features/research/actions/synthesis";
import { formatCredits } from "@/src/features/research/domain/assist-mode";
import { MIN_SYNTHESIS_SOURCES } from "@/src/features/research/domain/limits";
import { Button } from "@/src/ui/button";
import { Card } from "@/src/ui/card";
import { Dialog } from "@/src/ui/dialog";
import { Spinner } from "@/src/ui/spinner";

// The Synthesis tab's one action, and the two things it has to say before it
// runs.
//
// Everything above it — the matrix, the coverage warnings — cost nothing and
// is already on screen. This is the only control here that spends anything,
// which is why it states its cost and why regenerating asks first: three
// artifacts are overwritten at once, and any hand-corrections in them go.

export function SynthesisPanel({
  projectId,
  qualifyingCount,
  hasResult,
  remainingCredits,
  allowanceCredits,
  children,
}: {
  projectId: string;
  /** Sources that would actually enter the pack. */
  qualifyingCount: number;
  hasResult: boolean;
  /** Read live from the usage period, not estimated. */
  remainingCredits: number;
  allowanceCredits: number;
  /** The rendered artifacts, built on the server. */
  children: ReactNode;
}) {
  const [state, formAction, pending] = useActionState<
    SynthesisFormState,
    FormData
  >(generateSynthesisAction, {});
  const [confirming, setConfirming] = useState(false);

  const belowThreshold = qualifyingCount < MIN_SYNTHESIS_SOURCES;

  return (
    <div id="synthesis-generate" className="scroll-mt-6 space-y-6">
      <Card tone="quiet" className="space-y-4">
        <div className="space-y-1.5">
          <h3 className="text-label font-medium text-faint">
            Synthesis
          </h3>
          <p className="text-ui leading-7 text-muted">
            One run reads every qualifying source card and produces themes,
            contradictions and a gap analysis together — one generation for all
            three, because the model needs the same sources in view for each.
          </p>
        </div>

        {belowThreshold ? (
          <p className="rounded-panel border border-border bg-surface px-4 py-3 text-ui leading-6 text-muted">
            {`${qualifyingCount} of your sources ${qualifyingCount === 1 ? "qualifies" : "qualify"}. A synthesis needs ${MIN_SYNTHESIS_SOURCES}: read in full, marked read, and carded. Below that there is nothing to compare.`}
          </p>
        ) : null}

        {state.message ? (
          <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
            {state.message}
          </p>
        ) : null}

        {state.excluded && state.excluded.length > 0 ? (
          <div className="rounded-panel border border-border bg-surface px-4 py-3">
            <p className="text-label font-medium text-faint">
              Not included
            </p>
            <ul className="mt-1.5 space-y-1">
              {state.excluded.map((entry) => (
                <li key={entry.title} className="text-ui leading-6 text-muted">
                  <span className="font-semibold">{entry.title}</span> —{" "}
                  {entry.reason}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          {hasResult ? (
            <Button
              type="button"
              size="sm"
              disabled={pending || belowThreshold}
              onClick={() => setConfirming(true)}
            >
              {pending ? <Spinner className="size-4 animate-spin" /> : null}
              {pending ? "Synthesising..." : "Regenerate"}
            </Button>
          ) : (
            <form action={formAction}>
              <input type="hidden" name="projectId" value={projectId} />
              <Button type="submit" size="sm" disabled={pending || belowThreshold}>
                {pending ? <Spinner className="size-4 animate-spin" /> : null}
                {pending
                  ? "Synthesising..."
                  : `Synthesise ${qualifyingCount} source${qualifyingCount === 1 ? "" : "s"}`}
              </Button>
            </form>
          )}

          {!belowThreshold ? (
            <span className="text-meta font-medium text-muted">
              {`One generation. ${formatCredits(remainingCredits)} of ${formatCredits(allowanceCredits)} credits left today.`}
            </span>
          ) : null}
        </div>
      </Card>

      {children}

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Regenerate the synthesis?"
      >
        <p className="text-ui leading-7 text-muted">
          This rewrites the themes, the contradictions and the gap analysis
          together, from the sources that qualify now. It spends one generation
          out of today&apos;s allowance.
        </p>

        <p className="mt-3 rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          Any corrections you have made to those three are replaced.
        </p>

        <form
          action={formAction}
          className="mt-6 flex justify-end gap-3"
          onSubmit={() => setConfirming(false)}
        >
          <input type="hidden" name="projectId" value={projectId} />
          <Button
            type="button"
            variant="secondary"
            onClick={() => setConfirming(false)}
          >
            Keep what I have
          </Button>
          <Button type="submit">Regenerate</Button>
        </form>
      </Dialog>
    </div>
  );
}
