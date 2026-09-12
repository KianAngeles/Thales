"use server";

import {
  ProgressEventType,
} from "@prisma/client";
import { redirect } from "next/navigation";
import { prisma } from "@/src/lib/db/client";
import { getErrorMessage } from "@/src/lib/errors";
import {
  isAnswerConfidence,
  type StoredAnswer,
} from "@/src/features/quizzes/domain/answers";
import { recordProgressEvent } from "@/src/server/progress";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import {
  revalidateQuizRoutes,
} from "@/src/features/quizzes/server/generation";

// Recording what a student scored on a quiz.
//
// Reading and grading, with no generation in it: no provider is called and
// nothing is metered, which is what separates it from generate.ts.

export type QuizAttemptFormState = {
  message?: string;
};

export async function submitQuizAttemptAction(
  _prevState: QuizAttemptFormState,
  formData: FormData,
): Promise<QuizAttemptFormState> {
  const appUser = await requireOnboardedAppUser();
  const quizSetId = String(formData.get("quizSetId") ?? "").trim();

  if (!quizSetId) {
    return {
      message: "Quiz reference is missing.",
    };
  }

  const quizSet = await prisma.quizSet.findFirst({
    where: {
      id: quizSetId,
      userId: appUser.id,
    },
    select: {
      id: true,
      documentId: true,
      collection: {
        select: {
          name: true,
        },
      },
      questions: {
        orderBy: {
          position: "asc",
        },
        select: {
          id: true,
          correctChoice: true,
          choices: true,
        },
      },
    },
  });

  if (!quizSet) {
    return {
      message: "Quiz not found.",
    };
  }

  if (quizSet.questions.length === 0) {
    return {
      message: "This quiz has no questions yet.",
    };
  }

  const answers: Record<string, StoredAnswer> = {};

  for (const question of quizSet.questions) {
    const submitted = String(formData.get(`answer-${question.id}`) ?? "").trim();
    const selectedChoice = Number.parseInt(submitted, 10);

    // Bounded by the question's own choices rather than a hardcoded 3.
    // `choices` is an unbounded String[], so a question with more than four
    // options would otherwise have its later answers rejected as if the user
    // had skipped the question.
    if (
      !Number.isInteger(selectedChoice) ||
      selectedChoice < 0 ||
      selectedChoice >= question.choices.length
    ) {
      return {
        message: "Answer every question before submitting the quiz.",
      };
    }

    // Optional: the run stays usable for anyone who ignores the prompt.
    const submittedConfidence = formData.get(`confidence-${question.id}`);
    const submittedElapsed = Number.parseInt(
      String(formData.get(`elapsed-${question.id}`) ?? ""),
      10,
    );

    answers[question.id] = {
      choice: selectedChoice,
      confidence: isAnswerConfidence(submittedConfidence)
        ? submittedConfidence
        : null,
      elapsedMs:
        Number.isInteger(submittedElapsed) && submittedElapsed >= 0
          ? submittedElapsed
          : null,
    };
  }

  const correctAnswers = quizSet.questions.filter(
    (question) => answers[question.id].choice === question.correctChoice,
  ).length;

  let attemptId: string;

  try {
    const attempt = await prisma.$transaction(async (tx) => {
      const createdAttempt = await tx.quizAttempt.create({
        data: {
          quizSetId: quizSet.id,
          correctAnswers,
          totalQuestions: quizSet.questions.length,
          answers,
        },
        select: {
          id: true,
        },
      });

      await recordProgressEvent(tx, {
        type: ProgressEventType.QUIZ_COMPLETED,
        userId: appUser.id,
        documentId: quizSet.documentId,
        metadata: {
          correctAnswers,
          totalQuestions: quizSet.questions.length,
          collectionName: quizSet.collection?.name,
        },
      });

      return createdAttempt;
    });

    attemptId = attempt.id;
  } catch (error) {
    return {
      message: getErrorMessage(
        error,
        "Quiz submission failed. Try again in a moment.",
        "quiz submission",
      ),
    };
  }

  revalidateQuizRoutes(quizSet.documentId);
  redirect(`/quizzes?set=${quizSet.id}&attempt=${attemptId}&notice=quiz-submitted`);
}
