"use client";

import { useId } from "react";
import type { StudySetKind } from "@/src/features/documents/domain/study-set-size";
import { FormMessage, PricedSubmitButton } from "@/src/features/documents/ui/priced-form";
import { StudySetPicker, type StudySetForm } from "@/src/features/documents/ui/study-set-picker";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";

// Choosing the size of a set that replaces one, after saying what is lost with
// the old one. A collection's first quiz uses it too, with no warning, because
// its price is only known after a press.

const numberFormat = new Intl.NumberFormat("en-US");

function counted(count: number, noun: string) {
  return `${numberFormat.format(count)} ${noun}${count === 1 ? "" : "s"}`;
}

/** What a new deck throws away, or null when the old one is empty. */
export function replacedDeckWarning(cards: number) {
  return cards > 0
    ? `This replaces your ${counted(cards, "card")} and ${cards === 1 ? "its" : "their"} review progress.`
    : null;
}

export type ExistingQuiz = {
  questions: number;
  /** Every attempt there is, not only the ones the page lists. */
  attempts: number;
};

/** What a new quiz throws away, or null when there is nothing to lose. */
export function replacedQuizWarning({ questions, attempts }: ExistingQuiz) {
  const losses = [
    questions > 0 ? `replaces your ${counted(questions, "question")}` : null,
    attempts > 0 ? `deletes ${counted(attempts, "past score")}` : null,
  ].filter((loss) => loss !== null);

  return losses.length > 0 ? `This ${losses.join(" and ")}.` : null;
}

type ReplaceStudySetDialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  warning: string | null;
  kind: StudySetKind;
  /** The document or collection the set is made from, as its action reads it. */
  source: { name: "documentId" | "collectionId"; id: string };
  form: StudySetForm;
  submitLabel: string;
  pendingLabel: string;
};

export function ReplaceStudySetDialog({
  open,
  onClose,
  title,
  warning,
  kind,
  source,
  form,
  submitLabel,
  pendingLabel,
}: ReplaceStudySetDialogProps) {
  const warningId = useId();

  function close() {
    // A message on screen has been read. One still to come has not, so closing
    // while the request runs leaves it for the page to show.
    form.dismissMessage();
    onClose();
  }

  return (
    <Dialog open={open} onClose={close} title={title} describedBy={warning ? warningId : undefined}>
      <form action={form.formAction} className="space-y-4">
        <input type="hidden" name={source.name} value={source.id} />

        {warning ? (
          <p id={warningId} className="rounded-panel border border-warning/45 px-4 py-3 text-ui leading-6 text-warning">
            {warning}
          </p>
        ) : null}

        <StudySetPicker
          kind={kind}
          prices={form.prices}
          value={form.count}
          onChange={form.setCount}
          disabled={form.pending}
        />

        <FormMessage>{form.message}</FormMessage>

        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="secondary" size="lg" className="min-h-11" onClick={close} disabled={form.pending}>
            Cancel
          </Button>
          <PricedSubmitButton form={form} label={submitLabel} pendingLabel={pendingLabel} />
        </div>
      </form>
    </Dialog>
  );
}
