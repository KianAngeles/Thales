"use client";

import { useId } from "react";
import { generateSummaryAction } from "@/src/features/documents/actions/summaries";
import { RegeneratingNote, useRegenerating } from "@/src/features/documents/ui/detail/regenerating-context";
import {
  FormMessage,
  PricedSubmitButton,
  usePricedAction,
} from "@/src/features/documents/ui/priced-form";
import { useUsage } from "@/src/features/usage/ui/usage-context";

type GenerateSummaryFormProps = {
  documentId: string;
  hasSummary: boolean;
  /** The most it can cost, worked out on the server. */
  price: number;
};

export function GenerateSummaryForm({
  documentId,
  hasSummary,
  price,
}: GenerateSummaryFormProps) {
  const form = usePricedAction(generateSummaryAction, { summary: price }, "summary");
  const { usage } = useUsage();
  const waitNoteId = useId();
  const regenerating = useRegenerating();

  return (
    <form action={form.formAction} className="min-w-0 space-y-4">
      <input type="hidden" name="documentId" value={documentId} />
      <input type="hidden" name="quotedCredits" value={form.price} />
      <FormMessage>{form.message}</FormMessage>
      {/* Regenerating is never the next step, so it does not wear the
          page's one primary button; generating for the first time is. */}
      <PricedSubmitButton
        form={form}
        label={hasSummary ? "Regenerate summary" : "Generate summary"}
        pendingLabel="Generating summary..."
        variant={hasSummary ? "secondary" : "primary"}
        size={hasSummary ? "sm" : "lg"}
        creditsLeft={usage?.remainingCredits}
        disabled={regenerating}
        describedBy={regenerating ? waitNoteId : undefined}
      />
      <RegeneratingNote id={waitNoteId} />
    </form>
  );
}
