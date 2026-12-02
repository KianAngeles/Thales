"use client";

import { useActionState } from "react";
import {
  generateQuizAction,
  type QuizGenerationFormState,
} from "@/src/features/quizzes/actions/generate";
import { Button } from "@/src/ui/button";
import { Spinner } from "@/src/ui/spinner";

type GenerateQuizFormProps = {
  documentId: string;
  hasQuiz: boolean;
};

export function GenerateQuizForm({
  documentId,
  hasQuiz,
}: GenerateQuizFormProps) {
  const [state, formAction, pending] = useActionState<
    QuizGenerationFormState,
    FormData
  >(generateQuizAction, {});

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
        variant={hasQuiz ? "secondary" : "primary"}
        size={hasQuiz ? "sm" : "lg"}
        disabled={pending}
      >
        {pending ? <Spinner className="size-4 animate-spin" /> : null}
        {pending
          ? "Generating quiz..."
          : hasQuiz
            ? "Regenerate quiz"
            : "Generate quiz"}
      </Button>
    </form>
  );
}
