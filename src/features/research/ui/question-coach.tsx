"use client";

import { startTransition, useActionState, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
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
import { normalizeTopic } from "@/src/features/research/domain/topic";
import { QuestionCandidates } from "@/src/features/research/ui/question-candidates";
import { QuestionEditor } from "@/src/features/research/ui/question-editor";
import {
  PricedSubmitButton,
  usePricedAction,
} from "@/src/features/documents/ui/priced-form";
import { useUsage } from "@/src/features/usage/ui/usage-context";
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

/** `topic` is the one the result is for. `stale`: another has been asked about since. */
type CoachState = QuestionCoachFormState & { stale?: boolean };

const COACH_PENDING_LABEL = "Interrogating your topic...";

function CoachHeading({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h3 className="text-label font-medium text-faint">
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
  price,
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
  /** The most a run can cost, whatever the topic, or null when this tab isn't open. */
  price: number | null;
  /** The saved question rendered on the server, shown when nothing is open. */
  summary: ReactNode;
}) {
  const router = useRouter();
  const coach = usePricedAction(
    async (previous: CoachState, formData: FormData): Promise<CoachState> => {
      try {
        const answer = await runQuestionCoachAction({}, formData);
        // Nothing ran, so the last answer still stands. One that couldn't be
        // saved is nowhere else.
        return answer.quote === undefined || !previous.result
          ? answer
          : {
              ...previous,
              ...answer,
              topic: previous.topic,
              stale: normalizeTopic(answer.topic) !== normalizeTopic(previous.topic),
            };
      } catch {
        return { message: "The coach could not answer just now. Your topic is still here — try again in a moment." };
      } finally {
        // The run can spend allowance, which the page shows.
        router.refresh();
      }
    },
    { run: price },
    "run",
    { topic },
  );
  const { state: coachState, formAction: runCoach, pending: coaching } = coach;
  const { usage } = useUsage();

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
    // A price change brings no new run, so a discarded one stays gone.
    if (coachState.quote === undefined) setDismissed(false);
  }

  // A run just completed wins over the one read off the row: the write that
  // persists it can fail, and the student has already paid for the
  // generation either way.
  const fresh: SavedCoachRun | null = coachState.result
    ? {
        topic: coachState.topic ?? "",
        result: coachState.result,
        generatedAt: coachState.generatedAt ?? new Date(),
        stale: coachState.stale ?? false,
      }
    : null;
  const shown = dismissed ? null : (fresh ?? savedRun);
  const result = shown?.result;
  const askLabel = result ? "Ask again" : "Interrogate my topic";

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
    payload.set("quotedCredits", String(coach.price ?? ""));

    setConfirmOpen(false);
    startTransition(() => runCoach(payload));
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
              <span className="text-meta font-medium text-muted">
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
          <p className="text-ui leading-7 text-muted">
            The coach has read no papers and knows nothing about your field. It
            can tell you whether a question is answerable, measurable and small
            enough to finish — not what anyone has found.
          </p>
        </div>

        <form action={runCoach} className="space-y-3">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="topic" value={topicValue} />
          <input type="hidden" name="quotedCredits" value={coach.price ?? ""} />

          <label className="block space-y-2">
            <span className="text-label font-medium text-faint">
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
            <p className="text-ui text-warning">{coachState.fieldErrors.topic}</p>
          ) : null}

          {coach.message ? (
            <div className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
              {coach.message}
            </div>
          ) : null}

          {/* A re-run overwrites nothing by itself, but it is the first step
              of replacing a question already saved, and it spends a request.
              With nothing saved there is nothing to warn about, so the button
              submits straight through. */}
          {saved ? (
            <Button
              type="button"
              onClick={() => setConfirmOpen(true)}
              disabled={coaching || !hasTopic}
            >
              {coaching ? <Spinner className="size-4 animate-spin" /> : null}
              {coaching ? COACH_PENDING_LABEL : askLabel}
            </Button>
          ) : (
            <PricedSubmitButton
              form={coach}
              label={askLabel}
              pendingLabel={COACH_PENDING_LABEL}
              size="md"
              creditsLeft={usage?.remainingCredits}
              disabled={!hasTopic}
            />
          )}
        </form>
      </Card>

      {shown && result ? (
        <div className="space-y-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Dated rather than current. These are proposals from a moment
                that has passed, and the panel should not imply the coach is
                standing behind them right now. */}
            <p className="text-meta font-medium text-muted">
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
            <p className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
              {discardState.message}
            </p>
          ) : null}

          {shown.stale ? (
            <p className="rounded-panel border border-warning/45 px-4 py-3.5 text-ui leading-6 text-warning">
              {`These answer an earlier topic${
                shown.topic ? ` — “${shown.topic}”` : ""
              }, not the one saved now. Ask again to get candidates for the current topic, or discard these.`}
            </p>
          ) : null}

          <CoachHeading title="What is wrong with the topic as stated">
            <p className="text-ui leading-8 text-foreground">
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
              <ul className="space-y-2 rounded-panel border border-warning/45 px-4 py-3.5">
                {result.warnings.map((warning) => (
                  <li key={warning} className="text-ui leading-7 text-warning">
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
          <p className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 py-1 text-meta font-medium text-muted">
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
        <p className="text-ui leading-7 text-muted">
          Your saved question stays exactly as it is until you save a new one.
          This spends one generation from today&apos;s allowance and replaces
          the candidates below.
        </p>

        {saved?.questionEditedAt ? (
          <p className="mt-3 rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
            You edited your question by hand. Saving one of the new candidates
            would replace that version.
          </p>
        ) : null}

        <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setConfirmOpen(false)}
          >
            Cancel
          </Button>
          <PricedSubmitButton
            form={coach}
            label="Ask again"
            pendingLabel={COACH_PENDING_LABEL}
            size="md"
            creditsLeft={usage?.remainingCredits}
            onClick={askAgain}
          />
        </div>
      </Dialog>
    </div>
  );
}
