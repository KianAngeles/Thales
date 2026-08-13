"use client";

import { useActionState } from "react";
import {
  generateSummaryAction,
  type SummaryFormState,
} from "@/app/_actions/summaries";
import { Button } from "@/app/_components/ui/button";
import { Spinner } from "@/app/_components/ui/spinner";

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

      <Button type="submit" size="lg" disabled={pending} className="gap-2">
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
