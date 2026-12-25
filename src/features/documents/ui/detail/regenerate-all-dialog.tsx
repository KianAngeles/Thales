"use client";

import { regenerateAllAction } from "@/src/features/documents/actions/regenerate";
import {
  FormMessage,
  PricedSubmitButton,
  usePricedAction,
} from "@/src/features/documents/ui/priced-form";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";

// Regenerating everything spends three generations out of a daily allowance
// and throws away any hand-edits in the summary, so it asks first and names
// exactly what it will rewrite. A deck or a quiz on its own asks first too, in
// replace-study-set-dialog.tsx, because review progress and past scores can't
// be brought back. Only the summary's own button runs at once.

type RegenerateAllDialogProps = {
  open: boolean;
  onClose: () => void;
  documentId: string;
  targets: string[];
  summaryEdited: boolean;
  /** The most all of it can cost, worked out on the server. */
  price: number;
};

export function RegenerateAllDialog({
  open,
  onClose,
  documentId,
  targets,
  summaryEdited,
  price,
}: RegenerateAllDialogProps) {
  const form = usePricedAction(regenerateAllAction, { total: price }, "total");

  function close() {
    form.dismissMessage();
    onClose();
  }

  // The dialog was closed before the answer came, so the page shows it.
  if (!open && form.message) {
    return (
      <div className="pb-3">
        <FormMessage>{form.message}</FormMessage>
      </div>
    );
  }

  return (
    <Dialog open={open} onClose={close} title="Regenerate everything?">
      <p className="text-ui leading-7 text-muted">
        This rewrites {targets.join(", ")} from the current notes and attached
        file. Each one is a separate generation against today&apos;s allowance.
      </p>

      {summaryEdited ? (
        <p className="mt-3 rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
          Your hand-edited summary will be replaced.
        </p>
      ) : null}

      {form.message ? (
        <div className="mt-3">
          <FormMessage>{form.message}</FormMessage>
        </div>
      ) : null}

      <form action={form.formAction} className="mt-6 flex flex-wrap justify-end gap-3">
        <input type="hidden" name="documentId" value={documentId} />
        <input type="hidden" name="quotedCredits" value={form.price} />
        <Button type="button" variant="secondary" size="lg" className="min-h-11" onClick={close} disabled={form.pending}>
          Cancel
        </Button>
        <PricedSubmitButton form={form} label="Regenerate everything" pendingLabel="Regenerating..." />
      </form>
    </Dialog>
  );
}
