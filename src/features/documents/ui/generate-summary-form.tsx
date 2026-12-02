"use client";

import { useActionState } from "react";
import {
  generateSummaryAction,
  type SummaryFormState,
} from "@/src/features/documents/actions/summaries";
import { Button } from "@/src/ui/button";
import { Spinner } from "@/src/ui/spinner";

type GenerateSummaryFormProps = {
  documentId: string;
  hasSummary: boolean;
};

export function GenerateSummaryForm({
  documentId,
  hasSummary,
}: GenerateSummaryFormProps) {
  const [state, formAction, pending] = useActionState<SummaryFormState, FormData>(
    generateSummaryAction,
    {},
  );

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="documentId" value={documentId} />

      {state.message ? (
        <div className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {state.message}
        </div>
      ) : null}

      {/* Regenerating is never the next step, so it does not wear the
          page's one primary button; generating for the first time is. */}
      <Button
        type="submit"
        variant={hasSummary ? "secondary" : "primary"}
        size={hasSummary ? "sm" : "lg"}
        disabled={pending}
      >
        {pending ? <Spinner className="size-4 animate-spin" /> : null}
        {pending
          ? "Generating summary..."
          : hasSummary
            ? "Regenerate summary"
            : "Generate summary"}
      </Button>
    </form>
  );
}
