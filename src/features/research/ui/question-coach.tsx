"use client";

import { useActionState, useState, type ReactNode } from "react";
import {
  discardCoachRunAction,
  runQuestionCoachAction,
  saveQuestionAction,
  type DiscardCoachRunFormState,
  type QuestionCoachFormState,
  type SaveQuestionFormState,
} from "@/src/features/research/actions/question";
import { RESEARCH_TOPIC_MAX_LENGTH } from "@/src/features/research/domain/limits";
import type {
  SavedCoachRun,
  SavedQuestion,
} from "@/src/features/research/domain/question";
import { QuestionCandidates } from "@/src/features/research/ui/question-candidates";
import { QuestionEditor } from "@/src/features/research/ui/question-editor";
import { Badge } from "@/src/ui/badge";
import { Button } from "@/src/ui/button";
import { Card } from "@/src/ui/card";
import { Dialog } from "@/src/ui/dialog";
import { Spinner } from "@/src/ui/spinner";
import { Textarea } from "@/src/ui/textarea";
import { formatDateTime } from "@/src/ui/format/dates";
import { useOpenUntilSaved } from "@/src/ui/hooks/use-open-until-saved";

// The Question tab.
//
// The coach interrogates a topic; it does not answer it, and it has read
// nothing. That is ADVICE level in docs/research/grounding-and-citations.md §3,
// and the panel says so on its face rather than leaving a student to work out
// why the advice never mentions a study — a model that sounds like it has read
// the literature is exactly what the level exists to prevent, so the interface
// should not imply it either.

const PROVIDER_LABELS: Record<string, string> = {
  GEMINI: "Gemini",
  GROQ: "Groq",
  OPENROUTER: "OpenRouter",
};

function CoachHeading({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
        {title}
      </h3>
      {children}
    </section>
  );
}

export function QuestionCoach({
  projectId,
  topic,
  saved,
  savedRun,
  summary,
}: {
  projectId: string;
  /** What was last asked about, so a reload does not blank the box. */
  topic: string;
  saved: SavedQuestion | null;
  /**
   * The last coach run, read back off the row.
   *
   * A run costs one of eighteen daily Gemini requests, so it outlives the
   * request that produced it rather than dying with the action state.
   */
  savedRun: SavedCoachRun | null;
  /** The saved question rendered on the server, shown when nothing is open. */
  summary: ReactNode;
}) {
  const [coachState, runCoach, coaching] = useActionState<
    QuestionCoachFormState,
    FormData
  >(runQuestionCoachAction, { topic });

  const [saveState, saveQuestion, saving] = useActionState<
    SaveQuestionFormState,
    FormData
  >(saveQuestionAction, {});

  // Held here rather than in the form so the confirmation dialog can submit
  // the same text the box is showing, and so an empty box can disable the run.
  const [topicValue, setTopicValue] = useState(topic);

  // Owned above the editor: the hook closes it when the action reports a
  // completed write, which it can only do while the state outlives the form.
  const [editing, setEditing] = useOpenUntilSaved(saveState);
  const [candidate, setCandidate] = useState<string | undefined>(undefined);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [discardState, discardRun, discarding] = useActionState<
    DiscardCoachRunFormState,
    FormData
  >(discardCoachRunAction, {});

  const hasTopic = topicValue.trim().length > 0;

  // Discarding clears the row, but a run still held in this component’s
  // action state would go on rendering straight through the revalidation.
  // Dismissed here on submit, and reset the moment a new run arrives —
  // adjusted during render rather than from an effect, the way
  // useOpenUntilSaved does it and for the same reason.
  const [dismissed, setDismissed] = useState(false);
  const [seenCoachState, setSeenCoachState] = useState(coachState);

  if (coachState !== seenCoachState) {
    setSeenCoachState(coachState);
    setDismissed(false);
  }

  // A run just completed wins over the one read off the row: the write that
  // persists it can fail, and the student has already paid for the
  // generation either way.
  const fresh: SavedCoachRun | null = coachState.result
    ? {
        topic: coachState.topic ?? "",
        result: coachState.result,
        generatedAt: coachState.generatedAt ?? new Date(),
        // Generated for the topic in the box a moment ago.
        stale: false,
      }
    : null;
  const shown = dismissed ? null : (fresh ?? savedRun);
  const result = shown?.result;

  function openEditor(next?: string) {
    setCandidate(next);
    setEditing(true);
  }

  /**
   * The same dispatch the form uses, called by hand from the confirmation.
   *
   * A second <form> inside the dialog would have to unmount itself mid-submit
   * to close, and cancelling the outer form from onSubmit would lean on
   * preventDefault suppressing a form action. Dispatching the action directly
   * is the thing both of those were approximating.
   */
  function askAgain() {
    const payload = new FormData();
    payload.set("projectId", projectId);
    payload.set("topic", topicValue);

    setConfirmOpen(false);
    runCoach(payload);
  }

  return (
    <div className="space-y-8">
      {editing ? (
        <Card tone="quiet">
          <QuestionEditor
            // Remounted per candidate so picking a second one actually reseeds
            // the box. Without it the state initialiser would never run again
            // and the first pick would look sticky.
            key={candidate ?? "own"}
            projectId={projectId}
            saved={saved}
            candidate={candidate}
            onCancel={() => setEditing(false)}
            state={saveState}
            formAction={saveQuestion}
            pending={saving}
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {saved ? summary : null}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant={saved ? "secondary" : "primary"}
              size="sm"
              onClick={() => openEditor()}
            >
              {saved ? "Edit question" : "Write my own question"}
            </Button>
            {saved?.questionEditedAt ? (
              <span className="text-xs font-medium text-muted">
                Edited by you — saving a coach candidate replaces your version.
              </span>
            ) : null}
          </div>
        </div>
      )}

      <Card tone="quiet" className="space-y-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge size="sm" tone="primary">
              Question coach
            </Badge>
            <Badge size="sm" tone="neutral">
              Process guidance only
            </Badge>
          </div>
          <p className="text-sm leading-7 text-muted">
            The coach has read no papers and knows nothing about your field. It
            can tell you whether a question is answerable, measurable and small
            enough to finish — not what anyone has found.
          </p>
        </div>

        <form action={runCoach} className="space-y-3">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="topic" value={topicValue} />

          <label className="block space-y-2">
            <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
              Your topic, in your own words
            </span>
            <Textarea
              value={topicValue}
              onChange={(event) => setTopicValue(event.target.value)}
              rows={3}
              maxLength={RESEARCH_TOPIC_MAX_LENGTH}
              className="min-h-[104px]"
              placeholder="Teacher workload and burnout in public secondary schools"
            />
          </label>

          {coachState.fieldErrors?.topic ? (
            <p className="text-sm text-error">{coachState.fieldErrors.topic}</p>
          ) : null}

          {coachState.message ? (
            <div className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm leading-6 text-error">
              {coachState.message}
            </div>
          ) : null}

          {/* A re-run overwrites nothing by itself, but it is the first step
              of replacing a question already saved, and it spends a request.
              With nothing saved there is nothing to warn about, so the button
              submits straight through. */}
          <Button
            type={saved ? "button" : "submit"}
            onClick={saved ? () => setConfirmOpen(true) : undefined}
            disabled={coaching || !hasTopic}
          >
            {coaching ? <Spinner className="size-4 animate-spin" /> : null}
            {coaching
              ? "Interrogating your topic..."
              : result
                ? "Ask again"
                : "Interrogate my topic"}
          </Button>
        </form>
      </Card>

      {shown && result ? (
        <div className="space-y-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Dated rather than current. These are proposals from a moment
                that has passed, and the panel should not imply the coach is
                standing behind them right now. */}
            <p className="text-xs font-medium text-muted">
              {`Coach run ${formatDateTime(shown.generatedAt)}`}
            </p>

            <form action={discardRun} onSubmit={() => setDismissed(true)}>
              <input type="hidden" name="projectId" value={projectId} />
              <Button type="submit" variant="ghost" size="sm" disabled={discarding}>
                {discarding ? "Discarding..." : "Discard this run"}
              </Button>
            </form>
          </div>

          {discardState.message ? (
            <p className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm leading-6 text-error">
              {discardState.message}
            </p>
          ) : null}

          {shown.stale ? (
            <p className="rounded-2xl border border-warning/20 bg-warning/10 px-4 py-3.5 text-sm leading-6 text-warning">
              {`These answer an earlier topic${
                shown.topic ? ` — “${shown.topic}”` : ""
              }, not the one saved now. Ask again to get candidates for the current topic, or discard these.`}
            </p>
          ) : null}

          <CoachHeading title="What is wrong with the topic as stated">
            <p className="text-sm leading-8 text-foreground">
              {result.critique}
            </p>
          </CoachHeading>

          <CoachHeading title="Sharper questions">
            <QuestionCandidates
              candidates={result.candidates}
              onUse={openEditor}
            />
          </CoachHeading>

          {result.warnings.length > 0 ? (
            <CoachHeading title="Data you may not be able to reach">
              <ul className="space-y-2 rounded-2xl border border-warning/20 bg-warning/10 px-4 py-3.5">
                {result.warnings.map((warning) => (
                  <li key={warning} className="text-sm leading-7 text-warning">
                    {warning}
                  </li>
                ))}
              </ul>
            </CoachHeading>
          ) : null}

          {/* Which model answered is known for the run in hand, not for one
              read back off the row — the column keeps the output, not the
              provider that produced it. The second half of the sentence is
              true of every run, so it is said either way. */}
          <p className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-surface-strong px-2.5 py-1 text-xs font-medium text-muted">
            {coachState.provider
              ? `Written by ${
                  PROVIDER_LABELS[coachState.provider] ?? coachState.provider
                }${coachState.model ? ` (${coachState.model})` : ""}. It has read nothing — check anything that sounds like a finding.`
              : "Written by a model that has read nothing — check anything that sounds like a finding."}
          </p>
        </div>
      ) : null}

      <Dialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Ask the coach again?"
      >
        <p className="text-sm leading-7 text-muted">
          Your saved question stays exactly as it is until you save a new one.
          This spends one generation from today&apos;s allowance and replaces
          the candidates below.
        </p>

        {saved?.questionEditedAt ? (
          <p className="mt-3 rounded-2xl border border-warning/15 bg-warning/10 px-4 py-3 text-sm leading-6 text-warning">
            You edited your question by hand. Saving one of the new candidates
            would replace that version.
          </p>
        ) : null}

        <div className="mt-6 flex justify-end gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setConfirmOpen(false)}
          >
            Cancel
          </Button>
          <Button type="button" onClick={askAgain}>
            Ask again
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
