"use client";

import { generateQuizAction } from "@/src/features/quizzes/actions/generate";
import type { StudySetPrices } from "@/src/features/documents/domain/study-set-size";
import { DocumentStudySetForm } from "@/src/features/documents/ui/document-study-set-form";
import {
  replacedQuizWarning,
  type ExistingQuiz,
} from "@/src/features/documents/ui/replace-study-set-dialog";

type GenerateQuizFormProps = {
  documentId: string;
  /** Worked out on the server from the stored document. */
  prices: StudySetPrices;
  /** The quiz a new one would replace. */
  existing: ExistingQuiz | null;
};

export function GenerateQuizForm({ documentId, prices, existing }: GenerateQuizFormProps) {
  return (
    <DocumentStudySetForm
      kind="quiz"
      noun="quiz"
      action={generateQuizAction}
      documentId={documentId}
      prices={prices}
      replaces={existing && { warning: replacedQuizWarning(existing) }}
    />
  );
}
