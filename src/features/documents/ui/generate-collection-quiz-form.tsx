"use client";

import { useActionState } from "react";
import {
  generateCollectionQuizAction,
  type QuizGenerationFormState,
} from "@/src/features/quizzes/actions/generate";
import { Spinner } from "@/src/ui/spinner";

type GenerateCollectionQuizFormProps = {
  collectionId: string;
  collectionName: string;
  /** Documents currently visible in this collection, after the origin filter. */
  documentCount: number;
  minimumDocuments: number;
  maximumDocuments: number;
  hasQuiz: boolean;
};

export function GenerateCollectionQuizForm({
  collectionId,
  collectionName,
  documentCount,
  minimumDocuments,
  maximumDocuments,
  hasQuiz,
}: GenerateCollectionQuizFormProps) {
  const [state, formAction, pending] = useActionState<
    QuizGenerationFormState,
    FormData
  >(generateCollectionQuizAction, {});

  const tooFewDocuments = documentCount < minimumDocuments;
  const willTrim = documentCount > maximumDocuments;

  return (
    <form action={formAction} className="w-full space-y-2">
      <input type="hidden" name="collectionId" value={collectionId} />

      {state.message ? (
        <div className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {state.message}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending || tooFewDocuments}
          title={
            tooFewDocuments
              ? `Add at least ${minimumDocuments} documents to "${collectionName}" to quiz across them.`
              : undefined
          }
          className="inline-flex h-10 items-center gap-2 rounded-full border border-primary bg-primary px-4 text-sm font-semibold text-on-primary transition hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? <Spinner className="size-4 animate-spin" /> : null}
          {pending
            ? "Generating collection quiz..."
            : hasQuiz
              ? "Regenerate collection quiz"
              : "Generate collection quiz"}
        </button>

        {tooFewDocuments ? (
          <span className="text-sm text-muted">
            Needs at least {minimumDocuments} documents to quiz across.
          </span>
        ) : willTrim ? (
          <span className="text-sm text-muted">
            Uses the {maximumDocuments} most recently updated documents.
          </span>
        ) : null}
      </div>
    </form>
  );
}
