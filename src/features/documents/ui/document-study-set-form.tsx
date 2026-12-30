"use client";

import { useId, useState } from "react";
import type { StudySetKind, StudySetPrices } from "@/src/features/documents/domain/study-set-size";
import {
  FormMessage,
  PricedSubmitButton,
  type PricedFormState,
} from "@/src/features/documents/ui/priced-form";
import { RegeneratingNote, useRegenerating } from "@/src/features/documents/ui/detail/regenerating-context";
import { ReplaceStudySetDialog } from "@/src/features/documents/ui/replace-study-set-dialog";
import { StudySetPicker, useStudySetForm } from "@/src/features/documents/ui/study-set-picker";
import { Button } from "@/src/ui/button";
import { Spinner } from "@/src/ui/spinner";

// A document's deck and quiz are made the same way. The first one is chosen on
// the page; replacing one goes through a dialog that says what is lost.

type DocumentStudySetFormProps = {
  kind: StudySetKind;
  noun: "flashcards" | "quiz";
  action: (state: PricedFormState, formData: FormData) => Promise<PricedFormState>;
  documentId: string;
  prices: StudySetPrices;
  /** Set when there is a set already; the warning is null if it is empty. */
  replaces: { warning: string | null } | null;
};

export function DocumentStudySetForm({
  kind,
  noun,
  action,
  documentId,
  prices,
  replaces,
}: DocumentStudySetFormProps) {
  const form = useStudySetForm(action, prices);
  const [open, setOpen] = useState(false);
  const waitNoteId = useId();
  const regenerating = useRegenerating();
  const describedBy = regenerating ? waitNoteId : undefined;
  const pendingLabel = `Generating ${noun}...`;

  if (replaces) {
    return (
      <>
        <div className="space-y-2">
          {/* Regenerating is never the next step, so it does not wear the
              page's one primary button; generating for the first time does.
              It stays enabled while a request runs, to open the dialog again. */}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setOpen(true)}
            disabled={regenerating}
            aria-describedby={describedBy}
          >
            {form.pending ? <Spinner className="size-4 animate-spin" /> : null}
            {form.pending ? pendingLabel : `Regenerate ${noun}`}
          </Button>
          <RegeneratingNote id={waitNoteId} />
          {open ? null : <FormMessage>{form.message}</FormMessage>}
        </div>
        <ReplaceStudySetDialog
          open={open}
          onClose={() => setOpen(false)}
          title={`Regenerate ${noun}?`}
          warning={replaces.warning}
          kind={kind}
          source={{ name: "documentId", id: documentId }}
          form={form}
          submitLabel={`Replace ${noun}`}
          pendingLabel={pendingLabel}
        />
      </>
    );
  }

  return (
    <form action={form.formAction} className="w-full min-w-0 space-y-4">
      <input type="hidden" name="documentId" value={documentId} />
      <StudySetPicker
        kind={kind}
        prices={form.prices}
        value={form.count}
        onChange={form.setCount}
        disabled={form.pending}
      />
      <FormMessage>{form.message}</FormMessage>
      <PricedSubmitButton
        form={form}
        label={`Generate ${noun}`}
        pendingLabel={pendingLabel}
        disabled={regenerating}
        describedBy={describedBy}
      />
      <RegeneratingNote id={waitNoteId} />
    </form>
  );
}
