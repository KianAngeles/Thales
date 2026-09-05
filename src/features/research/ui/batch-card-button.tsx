"use client";

import { useActionState, useState } from "react";
import {
  generateMissingCardsAction,
  type BatchCardFormState,
} from "@/src/features/research/actions/source-cards";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Spinner } from "@/src/ui/spinner";

// "Generate all missing", with what it costs said first.
//
// The numbers in the confirmation come from the live usage period, not from an
// estimate — `generateMissingCardsAction` reads the snapshot before it returns
// a plan. That matters because the question the student is actually asking is
// "will this use up my afternoon", and an estimate cannot answer it.
//
// The count is of cards that will *run*, not of sources missing one: a scanned
// PDF cannot have a card on this path and is excluded from the plan, so the
// number shown is the number that happens.

export function BatchCardButton({ projectId }: { projectId: string }) {
  const [state, formAction, pending] = useActionState<
    BatchCardFormState,
    FormData
  >(generateMissingCardsAction, {});
  const [dismissed, setDismissed] = useState(false);

  const plan = dismissed ? undefined : state.plan;

  return (
    <>
      <form
        action={formAction}
        onSubmit={() => setDismissed(false)}
        className="contents"
      >
        <input type="hidden" name="projectId" value={projectId} />
        <Button type="submit" variant="secondary" size="sm" disabled={pending}>
          {pending ? <Spinner className="size-4 animate-spin" /> : null}
          {pending ? "Generating cards..." : "Generate all missing cards"}
        </Button>
      </form>

      {state.message && !plan ? (
        <p className="w-full text-sm leading-6 text-muted">{state.message}</p>
      ) : null}

      {state.saved && state.completed ? (
        <p className="w-full text-sm leading-6 text-success">
          {`${state.completed} card${state.completed === 1 ? "" : "s"} generated.`}
        </p>
      ) : null}

      <Dialog
        open={Boolean(plan)}
        onClose={() => setDismissed(true)}
        title="Generate the missing cards?"
      >
        {plan ? (
          <>
            <p className="text-sm leading-7 text-muted">
              {`This will read ${plan.count} source${plan.count === 1 ? "" : "s"} and write a card for each — ${plan.count} generation${plan.count === 1 ? "" : "s"} against today's allowance.`}
            </p>

            <p className="mt-3 rounded-2xl border border-border/60 bg-surface-strong px-4 py-3 text-sm leading-6 text-muted">
              {`You have ${plan.remainingCredits} of ${plan.allowanceCredits} credits left today.`}
            </p>

            <p className="mt-3 text-sm leading-6 text-muted">
              Each card is charged separately, so if you run out partway the
              cards already written are kept.
            </p>

            <form
              action={formAction}
              className="mt-6 flex justify-end gap-3"
              onSubmit={() => setDismissed(true)}
            >
              <input type="hidden" name="projectId" value={projectId} />
              <input type="hidden" name="confirmed" value="true" />
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDismissed(true)}
              >
                Cancel
              </Button>
              <Button type="submit">
                {`Generate ${plan.count} card${plan.count === 1 ? "" : "s"}`}
              </Button>
            </form>
          </>
        ) : null}
      </Dialog>
    </>
  );
}
