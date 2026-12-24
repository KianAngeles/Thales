"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import {
  generateNextMissingCardAction,
  planMissingCardsAction,
  type BatchCardFormState,
} from "@/src/features/research/actions/source-cards";
import {
  runCardBatch,
  type BatchProgress,
} from "@/src/features/research/ui/card-batch-runner";
import { PricedSubmitButton } from "@/src/features/documents/ui/priced-form";
import { formatAssistCost, formatCredits } from "@/src/features/research/domain/assist-mode";
import { startReading, stopReading } from "@/src/features/research/ui/card-reading-store";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Spinner } from "@/src/ui/spinner";

// "Generate all missing", with what it costs said first, then paced.
//
// The numbers in the confirmation come from the live usage period, not from an
// estimate — `planMissingCardsAction` reads the snapshot before it returns a
// plan. That matters because the question the student is actually asking is
// "will this use up my afternoon", and an estimate cannot answer it.
//
// The count is of cards that will *run*, not of sources missing one: a scanned
// PDF cannot have a card on this path and is excluded from the plan, so the
// number shown is the number that happens.
//
// Once confirmed, the batch runs one card per request from this component
// (`card-batch-runner.ts`). On the free models that is the difference between
// finishing and failing: Groq takes about one paper a minute, and the batch
// counts down its limit instead of stopping at it. Leaving the page stops the
// batch, and every card finished by then is already saved.

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function BatchCardButton({
  projectId,
  missingCardCount,
}: {
  projectId: string;
  /** Rendered even at zero, so a batch that just finished can say so. */
  missingCardCount: number;
}) {
  const [state, formAction, planning] = useActionState<
    BatchCardFormState,
    FormData
  >(planMissingCardsAction, {});
  const [dismissed, setDismissed] = useState(false);
  const [progress, setProgress] = useState<BatchProgress | null>(null);
  const stopRequested = useRef(false);

  // Unmounting — leaving the tab, navigating away — ends the loop at its next
  // step. The card in flight still finishes and is saved server side.
  useEffect(() => {
    stopRequested.current = false;

    return () => {
      stopRequested.current = true;
    };
  }, []);

  const running = progress !== null && progress.phase !== "finished";
  const plan = dismissed || running ? undefined : state.plan;

  async function start(agreed: NonNullable<BatchCardFormState["plan"]>) {
    setDismissed(true);
    stopRequested.current = false;
    // While it runs, a section card in the chat beside this tab shows these
    // papers as reading rather than offering to read them again.
    const reading = agreed.sourceIds;
    startReading(reading);

    try {
      await runCardBatch({
        // Only the papers that were counted, each at the price that was shown.
        generateNext: (skipSourceIds) =>
          generateNextMissingCardAction(projectId, skipSourceIds, reading, agreed.cardCredits),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        onProgress: setProgress,
        shouldStop: () => stopRequested.current,
      });
    } finally {
      stopReading(reading);
    }
  }

  if (missingCardCount === 0 && progress === null && !state.message) {
    return null;
  }

  return (
    <>
      {missingCardCount > 0 && !running ? (
        <form
          action={formAction}
          onSubmit={() => {
            setDismissed(false);
            setProgress(null);
          }}
          className="contents"
        >
          <input type="hidden" name="projectId" value={projectId} />
          <Button type="submit" variant="secondary" size="sm" disabled={planning}>
            {planning ? <Spinner className="size-4 animate-spin" /> : null}
            Generate all missing cards
          </Button>
        </form>
      ) : null}

      {state.message && !plan && progress === null ? (
        <p className="w-full text-ui leading-6 text-muted">{state.message}</p>
      ) : null}

      {progress ? (
        <BatchStatus
          progress={progress}
          onStop={() => {
            stopRequested.current = true;
          }}
        />
      ) : null}

      <Dialog
        open={Boolean(plan)}
        onClose={() => setDismissed(true)}
        title="Generate the missing cards?"
      >
        {plan ? (
          <>
            <p className="text-ui leading-7 text-muted">
              {`This will read ${plan.count} source${plan.count === 1 ? "" : "s"} and write a card for each — ${plan.count} generation${plan.count === 1 ? "" : "s"} against today's allowance.`}
            </p>

            <p className="mt-3 rounded-panel border border-border bg-surface-2 px-4 py-3 text-ui leading-6 text-muted">
              {`You have ${formatCredits(plan.remainingCredits)} of ${formatCredits(plan.allowanceCredits)} credits left today.`}
            </p>

            <p className="mt-3 text-ui leading-6 text-muted">
              {`Each card uses ${formatAssistCost(plan.cardCredits)}. `}
              Each is charged separately, so if you run out partway the
              cards already written are kept. On the free models this takes a
              while — they accept about one paper a minute, and the batch waits
              for them rather than failing. Keep this page open until it
              finishes.
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDismissed(true)}
              >
                Cancel
              </Button>
              <PricedSubmitButton
                form={{ pending: false, price: plan.count * plan.cardCredits }}
                label={`Generate ${plural(plan.count, "card")}`}
                pendingLabel=""
                size="md"
                // Enough for one card is enough to start: what is read is kept.
                creditsLeft={plan.cardCredits > plan.remainingCredits ? plan.remainingCredits : undefined}
                onClick={() => void start(plan)}
              />
            </div>
          </>
        ) : null}
      </Dialog>
    </>
  );
}

function BatchStatus({
  progress,
  onStop,
}: {
  progress: BatchProgress;
  onStop: () => void;
}) {
  const done = plural(progress.completed, "card");
  const partial =
    progress.partialReads > 0
      ? ` ${progress.partialReads} of them ${progress.partialReads === 1 ? "is a partial read" : "are partial reads"} — the paper was too long to send whole, so check those against the PDF.`
      : "";

  return (
    <div className="w-full space-y-2" aria-live="polite">
      {progress.phase === "running" ? (
        <p className="flex items-center gap-2 text-ui leading-6 text-muted">
          <Spinner className="size-4 animate-spin" />
          {`Generating cards — ${done} done so far.`}
          <StopButton onStop={onStop} />
        </p>
      ) : null}

      {progress.phase === "waiting" ? (
        <div className="space-y-1">
          <p className="flex flex-wrap items-center gap-2 text-ui leading-6 text-muted">
            <Spinner className="size-4 animate-spin" />
            {`Waiting ${progress.waitSeconds ?? 0}s for the free models' limit to reopen, then continuing with "${progress.currentTitle ?? "the next source"}" — ${done} done so far.`}
            <StopButton onStop={onStop} />
          </p>
        </div>
      ) : null}

      {progress.phase === "finished" ? (
        <p
          className={[
            "text-ui leading-6",
            progress.stoppedReason ? "text-warning" : "text-foreground",
          ].join(" ")}
        >
          {progress.cancelled
            ? `Stopped. ${done} generated and saved.${partial}`
            : progress.stoppedReason
              ? `${progress.stoppedReason}${progress.newCardCredits ? ` Each card now uses ${formatAssistCost(progress.newCardCredits)}.` : ""} ${done} generated before it stopped, and saved.${partial}`
              : `${done} generated.${partial}`}
        </p>
      ) : null}

      {progress.skipped.length > 0 ? (
        <ul className="space-y-1">
          {progress.skipped.map((entry, index) => (
            // Titles are not unique — two uploads of differently named copies
            // of one paper can share one — and a skipped source is listed once.
            <li key={`${index}-${entry.title}`} className="text-ui leading-6 text-muted">
              <span className="font-semibold">{entry.title}</span> —{" "}
              {entry.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function StopButton({ onStop }: { onStop: () => void }) {
  return (
    <Button type="button" variant="secondary" size="sm" onClick={onStop}>
      Stop
    </Button>
  );
}
