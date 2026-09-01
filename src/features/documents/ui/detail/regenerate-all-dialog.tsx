"use client";

import { useActionState } from "react";
import {
  regenerateAllAction,
  type RegenerateAllFormState,
} from "@/src/features/documents/actions/regenerate";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Spinner } from "@/src/ui/spinner";

// Regenerating everything spends three generations out of a daily allowance
// and throws away any hand-edits in the summary, so it asks first and names
// exactly what it will rewrite. The per-artifact "Regenerate" buttons on each
// tab stay unconfirmed — one generation, one edit lost, undone by pressing the
// same button again.

type RegenerateAllDialogProps = {
  open: boolean;
  onClose: () => void;
  documentId: string;
  targets: string[];
  summaryEdited: boolean;
};

export function RegenerateAllDialog({
  open,
  onClose,
  documentId,
  targets,
  summaryEdited,
}: RegenerateAllDialogProps) {
  const [state, formAction, pending] = useActionState<
    RegenerateAllFormState,
    FormData
  >(regenerateAllAction, {});

  return (
    <Dialog open={open} onClose={onClose} title="Regenerate everything?">
      <p className="text-sm leading-7 text-muted">
        This rewrites {targets.join(", ")} from the current notes and attached
        file. Each one is a separate generation against today&apos;s allowance.
      </p>

      {summaryEdited ? (
        <p className="mt-3 rounded-2xl border border-warning/15 bg-warning/10 px-4 py-3 text-sm leading-6 text-warning">
          Your hand-edited summary will be replaced.
        </p>
      ) : null}

      {state.message ? (
        <p className="mt-3 rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm leading-6 text-error">
          {state.message}
        </p>
      ) : null}

      <form action={formAction} className="mt-6 flex justify-end gap-3">
        <input type="hidden" name="documentId" value={documentId} />
        <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Spinner className="size-4 animate-spin" /> : null}
          {pending ? "Regenerating..." : "Regenerate everything"}
        </Button>
      </form>
    </Dialog>
  );
}
