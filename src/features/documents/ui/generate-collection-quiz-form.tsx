"use client";

import { useEffect, useRef, useState } from "react";
import {
  generateCollectionQuizAction,
  quoteCollectionQuizAction,
} from "@/src/features/quizzes/actions/generate";
import type { StudySetPrices } from "@/src/features/documents/domain/study-set-size";
import { FormMessage, restoreFocus } from "@/src/features/documents/ui/priced-form";
import {
  ReplaceStudySetDialog,
  replacedQuizWarning,
  type ExistingQuiz,
} from "@/src/features/documents/ui/replace-study-set-dialog";
import { useStudySetForm } from "@/src/features/documents/ui/study-set-picker";
import { Spinner } from "@/src/ui/spinner";

// Pricing a collection means reading every document in it, which is too slow
// for the library page. So the first press asks for the price, and the dialog
// with the choice opens once it is known.

const quoteFailed = "The price could not be worked out. Try again in a moment.";
/** Never shown: the dialog opens only once the real prices are in. */
const noPrices: StudySetPrices = { 10: 0, 20: 0, 30: 0 };

type GenerateCollectionQuizFormProps = {
  collectionId: string;
  collectionName: string;
  /** Documents currently visible in this collection, after the origin filter. */
  documentCount: number;
  minimumDocuments: number;
  maximumDocuments: number;
  /** The quiz a new one would replace. */
  quiz: ExistingQuiz | null;
};

export function GenerateCollectionQuizForm({
  collectionId,
  collectionName,
  documentCount,
  minimumDocuments,
  maximumDocuments,
  quiz,
}: GenerateCollectionQuizFormProps) {
  const [prices, setPrices] = useState(noPrices);
  const form = useStudySetForm(generateCollectionQuizAction, prices);
  const [open, setOpen] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState<string>();
  const openButton = useRef<HTMLButtonElement>(null);
  const focusOwed = useRef(false);

  const tooFewDocuments = documentCount < minimumDocuments;
  const willTrim = documentCount > maximumDocuments;

  // The button is disabled while the price is checked, so it loses focus, and
  // the dialog has nothing to give focus back to when it closes.
  useEffect(() => {
    if (!open && !quoting && focusOwed.current) {
      focusOwed.current = false;
      restoreFocus(openButton.current);
    }
  }, [open, quoting]);

  async function choose() {
    focusOwed.current = true;

    // A request is still running behind the closed dialog: show that one.
    if (form.pending) {
      setOpen(true);
      return;
    }

    setQuoting(true);
    setQuoteError(undefined);
    form.dismissMessage();

    try {
      const result = await quoteCollectionQuizAction(collectionId);

      if ("message" in result) {
        setQuoteError(result.message);
      } else {
        setPrices(result.prices);
        form.clearQuotes();
        setOpen(true);
      }
    } catch {
      setQuoteError(quoteFailed);
    } finally {
      setQuoting(false);
    }
  }

  return (
    <>
      <div className="w-full space-y-2">
        <FormMessage>{quoteError ?? (open ? undefined : form.message)}</FormMessage>

        <div className="flex flex-wrap items-center gap-3">
          <button
            ref={openButton}
            type="button"
            onClick={() => { void choose(); }}
            disabled={quoting || tooFewDocuments}
            title={
              tooFewDocuments
                ? `Add at least ${minimumDocuments} documents to "${collectionName}" to quiz across them.`
                : undefined
            }
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-primary bg-primary px-4 text-ui font-semibold text-on-primary transition hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
          >
            {quoting || form.pending ? <Spinner className="size-4 animate-spin" /> : null}
            {quoting
              ? "Checking the price…"
              : form.pending
                ? "Generating collection quiz..."
                : quiz
                  ? "Regenerate collection quiz"
                  : "Generate collection quiz"}
          </button>

          {tooFewDocuments ? (
            <span className="text-ui text-muted">
              Needs at least {minimumDocuments} documents to quiz across.
            </span>
          ) : willTrim ? (
            <span className="text-ui text-muted">
              Uses the {maximumDocuments} most recently updated documents.
            </span>
          ) : null}
        </div>
      </div>

      <ReplaceStudySetDialog
        open={open}
        onClose={() => setOpen(false)}
        title={quiz ? "Regenerate collection quiz?" : "Generate collection quiz"}
        warning={quiz && replacedQuizWarning(quiz)}
        kind="quiz"
        source={{ name: "collectionId", id: collectionId }}
        form={form}
        submitLabel="Generate collection quiz"
        pendingLabel="Generating collection quiz..."
      />
    </>
  );
}
