"use client";

import { useEffect, useRef } from "react";
import type { RegenerateAll } from "@/src/features/documents/ui/detail/use-regenerate-all";
import {
  FormMessage,
  PricedSubmitButton,
  restoreFocus,
} from "@/src/features/documents/ui/priced-form";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Spinner } from "@/src/ui/spinner";

// Regenerating everything spends up to three generations out of a daily
// allowance and throws away any hand-edits in the summary, so it asks first and
// names exactly what it will rewrite. A deck or a quiz on its own asks first
// too, in replace-study-set-dialog.tsx, because review progress and past scores
// can't be brought back. Only the summary's own button runs at once.
//
// The run itself is in use-regenerate-all.ts. This only shows it.

/** Where it is, and what that means for the rest of the page. */
function RegenerateProgress({ run }: { run: RegenerateAll }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-ui font-medium text-foreground">
        <Spinner className="size-4 shrink-0 animate-spin" />
        <p>{run.progress || "Checking the price..."}</p>
      </div>
      <p className="text-meta leading-5 text-muted">
        Stay on this page until it&apos;s done. If you leave, the part that&apos;s running may still finish and be
        charged, and the rest won&apos;t start. You can read, chat and open links. Saving, deleting and generating
        are off here, and signing out or changing your chat list waits for the part that&apos;s running.
      </p>
    </div>
  );
}

function RegenerateReport({ run }: { run: RegenerateAll }) {
  return run.report ? (
    <p
      className={[
        "rounded-panel border px-4 py-3 text-ui leading-6",
        run.report.allDone ? "border-border-strong text-foreground" : "border-warning/45 text-warning",
      ].join(" ")}
    >
      {run.report.text}
    </p>
  ) : null;
}

/** Read out when it changes. Always there, or a screen reader would miss the first change. */
function Announcement({ run, inDialog }: { run: RegenerateAll; inDialog: boolean }) {
  return (
    <div role="status" className="sr-only">
      {run.announcement?.inDialog === inDialog ? run.announcement.text : null}
    </div>
  );
}

type RegenerateAllDialogProps = {
  run: RegenerateAll;
  targets: string[];
  summaryEdited: boolean;
};

export function RegenerateAllDialog({ run, targets, summaryEdited }: RegenerateAllDialogProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const busy = run.running || run.report !== null;

  // The button that was pressed is gone, or off, once it runs.
  useEffect(() => {
    if (busy) restoreFocus(closeButton.current);
  }, [busy]);

  return (
    <Dialog open={run.open} onClose={run.close} title={busy ? "Regenerate everything" : "Regenerate everything?"}>
      <Announcement run={run} inDialog />

      {run.running ? <RegenerateProgress run={run} /> : null}
      <RegenerateReport run={run} />

      {busy ? null : (
        <>
          <p className="text-ui leading-7 text-muted">
            This rewrites {targets.join(", ")} from the current notes and attached
            file. Each one is a separate generation against today&apos;s allowance.
          </p>

          {summaryEdited ? (
            <p className="mt-3 rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
              Your hand-edited summary will be replaced.
            </p>
          ) : null}

          {run.refusal ? (
            <div className="mt-3">
              <FormMessage>{run.refusal}</FormMessage>
            </div>
          ) : null}
        </>
      )}

      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button ref={closeButton} type="button" variant="secondary" size="lg" className="min-h-11" onClick={run.close}>
          {busy ? "Close" : "Cancel"}
        </Button>
        {busy ? null : (
          <PricedSubmitButton
            form={{ pending: false, price: run.price }}
            label="Regenerate everything"
            pendingLabel=""
            onClick={() => void run.start()}
          />
        )}
      </div>
    </Dialog>
  );
}

/** The same on the page, for when the dialog is closed. */
export function RegenerateAllStatus({ run }: { run: RegenerateAll }) {
  const shown = !run.open && (run.running || run.report !== null || run.refusal !== null);

  return (
    <>
      <Announcement run={run} inDialog={false} />
      {shown ? (
        <div className="space-y-2 pb-3">
          {run.running ? <RegenerateProgress run={run} /> : null}
          <RegenerateReport run={run} />
          {run.refusal ? <FormMessage>{run.refusal}</FormMessage> : null}
          {run.running ? null : (
            <Button type="button" variant="ghost" size="sm" onClick={run.dismiss}>
              Dismiss
            </Button>
          )}
        </div>
      ) : null}
    </>
  );
}
