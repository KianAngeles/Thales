"use client";

import { useActionState } from "react";
import {
  generateQuizAction,
  type QuizGenerationFormState,
} from "@/app/_actions/quizzes";
import { Button } from "@/app/_components/ui/button";
import { Spinner } from "@/app/_components/ui/spinner";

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

      <Button type="submit" size="lg" disabled={pending} className="gap-2">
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
