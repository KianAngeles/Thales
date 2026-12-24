"use client";

import { useActionState, useState } from "react";
import {
  addSectionAction,
  createOutlineAction,
  generateBriefsAction,
  type OutlineFormState,
} from "@/src/features/research/actions/outline";
import {
  PricedSubmitButton,
  usePricedAction,
} from "@/src/features/documents/ui/priced-form";
import { formatCredits } from "@/src/features/research/domain/assist-mode";
import { MAX_SECTIONS_PER_PROJECT } from "@/src/features/research/domain/limits";
import { useUsage } from "@/src/features/usage/ui/usage-context";
import { Button } from "@/src/ui/button";
import { Card } from "@/src/ui/card";
import { Dialog } from "@/src/ui/dialog";
import { Input } from "@/src/ui/input";
import { Spinner } from "@/src/ui/spinner";

// The Outline tab's controls: create the skeleton, write the briefs, add a
// section.
//
// **Two buttons, not one, and the split is the point.** Creating the skeleton is
// free — it is `createMany` over the project's template and spends nothing.
// Writing the briefs is the one metered call in R4. Keeping them apart means a
// student sees the shape of their paper before deciding whether to pay for the
// briefs, and a failed generation leaves a usable outline behind rather than
// nothing at all.

export function OutlineControls({
  projectId,
  sectionCount,
  briefCount,
  editedBriefCount,
  qualifyingCount,
  hasResearchQuestion,
  hasSynthesis,
  price,
  remainingCredits,
  allowanceCredits,
}: {
  projectId: string;
  sectionCount: number;
  briefCount: number;
  editedBriefCount: number;
  qualifyingCount: number;
  hasResearchQuestion: boolean;
  hasSynthesis: boolean;
  /** The most writing every brief can cost, or null when this tab isn't open. */
  price: number | null;
  remainingCredits: number;
  allowanceCredits: number;
}) {
  const [createState, createAction, creating] = useActionState<
    OutlineFormState,
    FormData
  >(createOutlineAction, {});
  const briefs = usePricedAction(generateBriefsAction, { all: price }, "all");
  const { state: briefState, formAction: briefAction, pending: writing } = briefs;
  const { usage } = useUsage();

  const [confirming, setConfirming] = useState(false);
  const [adding, setAdding] = useState(false);

  const hasOutline = sectionCount > 0;
  const hasBriefs = briefCount > 0;

  return (
    <div className="space-y-4">
      <Card tone="quiet" className="space-y-4">
        <div className="space-y-1.5">
          <h3 className="text-label font-medium text-faint">
            Outline
          </h3>
          <p className="text-ui leading-7 text-muted">
            The skeleton comes from your project&apos;s template and costs
            nothing. Writing the briefs is one generation for every chapter at
            once — the model needs the whole paper in view to keep them from
            overlapping. Each chapter&apos;s parts draft with its brief.
          </p>
        </div>

        {!hasResearchQuestion ? (
          <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
            Save a research question first. You can create the section structure
            now, but a brief has to be about something.
          </p>
        ) : null}

        {hasOutline && !hasSynthesis ? (
          // Roadmap §7: generation is allowed without a synthesis, with a banner
          // saying the briefs will be generic. Allowed rather than blocked
          // because the structure is useful on its own.
          <p className="rounded-panel border border-border bg-surface px-4 py-3 text-ui leading-6 text-muted">
            You have not synthesised your sources yet. Briefs written now will
            describe the shape of each section without drawing on your
            literature. You can regenerate them afterwards.
          </p>
        ) : null}

        {createState.alreadyPresent ? (
          <p className="rounded-panel border border-border bg-surface px-4 py-3 text-ui leading-6 text-muted">
            That outline already existed, so nothing was added.
          </p>
        ) : null}

        {createState.message ? (
          <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
            {createState.message}
          </p>
        ) : null}

        {briefs.message ? (
          <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
            {briefs.message}
          </p>
        ) : null}

        {briefState.preservedEdits && briefState.preservedEdits > 0 ? (
          <p className="rounded-panel border border-border bg-surface px-4 py-3 text-ui leading-6 text-muted">
            {`${briefState.preservedEdits} brief${briefState.preservedEdits === 1 ? "" : "s"} you had edited ${briefState.preservedEdits === 1 ? "was" : "were"} left as ${briefState.preservedEdits === 1 ? "it was" : "they were"}. Regenerate a single section to replace one.`}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          {!hasOutline ? (
            <form action={createAction}>
              <input type="hidden" name="projectId" value={projectId} />
              <Button type="submit" size="sm" disabled={creating}>
                {creating ? <Spinner className="size-4 animate-spin" /> : null}
                {creating ? "Creating" : "Create the outline"}
              </Button>
            </form>
          ) : hasBriefs ? (
            <Button
              type="button"
              size="sm"
              disabled={writing || !hasResearchQuestion}
              onClick={() => setConfirming(true)}
            >
              {writing ? <Spinner className="size-4 animate-spin" /> : null}
              {writing ? "Writing briefs" : "Regenerate all briefs"}
            </Button>
          ) : (
            <form action={briefAction}>
              <input type="hidden" name="projectId" value={projectId} />
              <input type="hidden" name="quotedCredits" value={briefs.price ?? ""} />
              <PricedSubmitButton
                form={briefs}
                label={`Write ${sectionCount} brief${sectionCount === 1 ? "" : "s"}`}
                pendingLabel="Writing briefs"
                size="sm"
                creditsLeft={usage?.remainingCredits}
                disabled={!hasResearchQuestion}
              />
            </form>
          )}

          {hasOutline ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setAdding(true)}
              disabled={sectionCount >= MAX_SECTIONS_PER_PROJECT}
            >
              Add a chapter
            </Button>
          ) : null}

          {hasOutline && hasResearchQuestion ? (
            <span className="text-meta font-medium text-muted">
              {`One generation for all ${sectionCount} chapters. ${formatCredits(remainingCredits)} of ${formatCredits(allowanceCredits)} credits left today.`}
            </span>
          ) : null}
        </div>

        {hasOutline && qualifyingCount === 0 && hasSynthesis ? (
          <p className="text-meta leading-5 text-muted">
            None of your sources qualify for a pack right now, so the briefs will
            not cite anything.
          </p>
        ) : null}
      </Card>

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Regenerate every brief?"
      >
        <p className="text-ui leading-7 text-muted">
          This rewrites the brief on every chapter, from your question and the
          sources that qualify now. It spends one generation out of
          today&apos;s allowance.
        </p>

        {editedBriefCount > 0 ? (
          <p className="mt-3 rounded-panel border border-border bg-surface px-4 py-3 text-ui leading-6 text-muted">
            {`${editedBriefCount} brief${editedBriefCount === 1 ? "" : "s"} you edited by hand ${editedBriefCount === 1 ? "is" : "are"} kept by default.`}
          </p>
        ) : null}

        <form
          action={briefAction}
          className="mt-6 space-y-4"
          onSubmit={() => setConfirming(false)}
        >
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="quotedCredits" value={briefs.price ?? ""} />

          {editedBriefCount > 0 ? (
            // Opt-in, never the default. Roadmap §7: regeneration preserves
            // student edits unless they say otherwise, and "otherwise" has to be
            // a deliberate act rather than a checkbox they did not notice.
            <label className="flex items-start gap-2.5 text-ui leading-6 text-muted">
              <input
                type="checkbox"
                name="replaceEdits"
                className="mt-1 size-4 rounded border-border text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <span>
                Replace the briefs I edited too. What I wrote in them will be
                overwritten.
              </span>
            </label>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setConfirming(false)}
            >
              Keep what I have
            </Button>
            <PricedSubmitButton
              form={briefs}
              label="Regenerate"
              pendingLabel="Writing briefs"
              size="md"
              creditsLeft={usage?.remainingCredits}
            />
          </div>
        </form>
      </Dialog>

      <AddSectionDialog
        projectId={projectId}
        open={adding}
        onClose={() => setAdding(false)}
      />
    </div>
  );
}

function AddSectionDialog({
  projectId,
  open,
  onClose,
}: {
  projectId: string;
  open: boolean;
  onClose: () => void;
}) {
  const [state, formAction, pending] = useActionState<OutlineFormState, FormData>(
    addSectionAction,
    {},
  );

  return (
    <Dialog open={open} onClose={onClose} title="Add a chapter">
      <p className="text-ui leading-7 text-muted">
        For a chapter your template does not include — an appendix, say. It is
        added at the end with one opening part to write in; move it with the
        arrows. To add a part to an existing chapter, use Add part under it.
      </p>

      <form action={formAction} className="mt-5 space-y-4">
        <input type="hidden" name="projectId" value={projectId} />

        <div className="space-y-1.5">
          <label
            htmlFor="new-section-title"
            className="block text-ui font-semibold text-foreground"
          >
            Title
          </label>
          <Input
            id="new-section-title"
            name="title"
            required
            placeholder="Definition of Terms"
            aria-describedby={state.message ? "new-section-error" : undefined}
          />
          {/* Outside the label, with aria-describedby: anything nested inside a
              <label> joins the field's accessible name, so a screen reader would
              read the error as part of "Title". */}
          {state.message ? (
            <p id="new-section-error" className="text-meta leading-5 text-warning">
              {state.message}
            </p>
          ) : null}
        </div>

        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Adding" : "Add chapter"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
