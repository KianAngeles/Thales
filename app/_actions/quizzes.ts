"use server";

import {
  DocumentExtractionStatus,
  DocumentIngestionStatus,
  ProgressEventType,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/app/_lib/prisma";
import {
  isAnswerConfidence,
  normalizeStoredAnswers,
  type StoredAnswer,
} from "@/app/_lib/quiz-answers";
import { recordProgressEvent } from "@/app/_lib/progress";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";
import { createServerSupabaseClient } from "@/app/_lib/supabase/server";
import {
  generateFlashcardsWithFallback,
  generateQuizWithFallback,
} from "@/app/_lib/ai/document-generation";
import type { AiDocumentContext } from "@/app/_lib/ai/grounding";
import { isAnyChatProviderConfigured } from "@/app/_lib/ai/study-partner-chain";
import {
  buildDocumentGroundingContext,
  documentGroundingSelect,
} from "@/app/_lib/document-grounding";

export type QuizGenerationFormState = {
  message?: string;
};

export type QuizAttemptFormState = {
  message?: string;
};

export type RemediationFlashcardsFormState = {
  message?: string;
};

function revalidateQuizRoutes(documentId: string) {
  revalidatePath("/dashboard");
  revalidatePath("/documents");
  revalidatePath(`/documents/${documentId}`);
  revalidatePath("/quizzes");
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return "Quiz generation failed. Try again in a moment.";
}

export async function generateQuizAction(
  _prevState: QuizGenerationFormState,
  formData: FormData,
): Promise<QuizGenerationFormState> {
  const appUser = await requireOnboardedAppUser();
  const documentId = String(formData.get("documentId") ?? "").trim();

  if (!documentId) {
    return {
      message: "Document reference is missing.",
    };
  }

  if (!isAnyChatProviderConfigured()) {
    return {
      message:
        "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before generating quizzes.",
    };
  }

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId: appUser.id,
    },
    select: {
      ...documentGroundingSelect,
      ingestionStatus: true,
      quizSet: {
        select: {
          id: true,
        },
      },
    },
  });

  if (!document) {
    return {
      message: "Document not found.",
    };
  }

  if (!document.content.trim() && !document.storagePath) {
    return {
      message: "Add source content or upload a PDF before generating a quiz.",
    };
  }

  try {
    const source = await buildDocumentGroundingContext(
      document,
      await createServerSupabaseClient(),
    );
    const generated = await generateQuizWithFallback(source);

    await prisma.$transaction(async (tx) => {
      const existingSet = await tx.quizSet.findUnique({
        where: {
          documentId: document.id,
        },
        select: {
          id: true,
        },
      });

      if (existingSet) {
        await tx.quizAttempt.deleteMany({
          where: {
            quizSetId: existingSet.id,
          },
        });

        await tx.quizQuestion.deleteMany({
          where: {
            quizSetId: existingSet.id,
          },
        });

        await tx.quizSet.update({
          where: {
            id: existingSet.id,
          },
          data: {
            title: `${document.title} quiz`,
            model: generated.model,
            provider: generated.provider,
            degradedGrounding: generated.degradedGrounding,
            generationCount: {
              increment: 1,
            },
            questions: {
              create: generated.value.map((question, index) => ({
                prompt: question.prompt,
                choices: question.choices,
                correctChoice: question.correctChoice,
                explanation: question.explanation,
                position: index,
              })),
            },
          },
        });
      } else {
        await tx.quizSet.create({
          data: {
            documentId: document.id,
            title: `${document.title} quiz`,
            model: generated.model,
            provider: generated.provider,
            degradedGrounding: generated.degradedGrounding,
            questions: {
              create: generated.value.map((question, index) => ({
                prompt: question.prompt,
                choices: question.choices,
                correctChoice: question.correctChoice,
                explanation: question.explanation,
                position: index,
              })),
            },
          },
        });
      }

      if (source.file && document.ingestionStatus !== DocumentIngestionStatus.READY) {
        await tx.document.update({
          where: {
            id: document.id,
          },
          data: {
            ingestionStatus: DocumentIngestionStatus.READY,
          },
        });
      }

      await recordProgressEvent(tx, {
        type: ProgressEventType.QUIZ_SAVED,
        userId: appUser.id,
        documentId: document.id,
        metadata: {
          regenerated: Boolean(document.quizSet),
        },
      });
    });
  } catch (error) {
    return {
      message: getErrorMessage(error),
    };
  }

  revalidateQuizRoutes(document.id);
  redirect(
    `/documents/${document.id}?notice=${document.quizSet ? "quiz-regenerated" : "quiz-generated"}`,
  );
}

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
      document: {
        userId: appUser.id,
      },
    },
    select: {
      id: true,
      documentId: true,
      questions: {
        orderBy: {
          position: "asc",
        },
        select: {
          id: true,
          correctChoice: true,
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

    if (!Number.isInteger(selectedChoice) || selectedChoice < 0 || selectedChoice > 3) {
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
        },
      });

      return createdAttempt;
    });

    attemptId = attempt.id;
  } catch (error) {
    return {
      message:
        error instanceof Error && error.message
          ? error.message
          : "Quiz submission failed. Try again in a moment.",
    };
  }

  revalidatePath("/dashboard");
  revalidatePath(`/documents/${quizSet.documentId}`);
  revalidatePath("/quizzes");
  redirect(`/quizzes?set=${quizSet.id}&attempt=${attemptId}&notice=quiz-submitted`);
}

export async function generateRemediationFlashcardsAction(
  _prevState: RemediationFlashcardsFormState,
  formData: FormData,
): Promise<RemediationFlashcardsFormState> {
  const appUser = await requireOnboardedAppUser();
  const attemptId = String(formData.get("attemptId") ?? "").trim();

  if (!attemptId) {
    return {
      message: "Attempt reference is missing.",
    };
  }

  if (!isAnyChatProviderConfigured()) {
    return {
      message:
        "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before generating flashcards.",
    };
  }

  const attempt = await prisma.quizAttempt.findFirst({
    where: {
      id: attemptId,
      quizSet: {
        document: {
          userId: appUser.id,
        },
      },
    },
    select: {
      id: true,
      quizSetId: true,
      answers: true,
      quizSet: {
        select: {
          documentId: true,
          document: {
            select: {
              title: true,
            },
          },
          questions: {
            orderBy: {
              position: "asc",
            },
            select: {
              id: true,
              prompt: true,
              choices: true,
              correctChoice: true,
              explanation: true,
            },
          },
        },
      },
    },
  });

  if (!attempt) {
    return {
      message: "Quiz attempt not found.",
    };
  }

  const answerMap = normalizeStoredAnswers(attempt.answers);
  // A right answer the student admits they guessed is a gap the score cannot
  // see, so it earns a card alongside the ones they got wrong.
  const missedQuestions = attempt.quizSet.questions.filter((question) => {
    const answer = answerMap[question.id];

    return (
      answer?.choice !== question.correctChoice || answer?.confidence === "guessed"
    );
  });

  if (missedQuestions.length === 0) {
    return {
      message: "No missed questions on this attempt — nothing to drill.",
    };
  }

  const documentTitle = attempt.quizSet.document.title;
  const documentId = attempt.quizSet.documentId;

  const notes = missedQuestions
    .map((question, index) => {
      const answer = answerMap[question.id];
      const yourAnswer = answer
        ? question.choices[answer.choice]
        : "(no answer)";

      // A guessed-but-correct answer is described as such, so the generated
      // card addresses shaky knowledge rather than a wrong belief.
      const wasGuessedCorrectly =
        answer?.choice === question.correctChoice &&
        answer?.confidence === "guessed";

      return [
        `${wasGuessedCorrectly ? "Guessed" : "Missed"} question ${index + 1}: ${question.prompt}`,
        `Your answer: ${yourAnswer}${wasGuessedCorrectly ? " (correct, but guessed)" : ""}`,
        `Correct answer: ${question.choices[question.correctChoice]}`,
        `Why: ${question.explanation}`,
      ].join("\n");
    })
    .join("\n\n");

  const syntheticSource: AiDocumentContext = {
    title: documentTitle,
    notes,
    summary: null,
    fileName: null,
    hasPdfSource: false,
    file: undefined,
    extractionStatus: DocumentExtractionStatus.PENDING,
    extractedText: "",
  };

  try {
    const generated = await generateFlashcardsWithFallback(syntheticSource);

    await prisma.$transaction(async (tx) => {
      const existingSet = await tx.flashcardSet.findUnique({
        where: {
          documentId,
        },
        select: {
          id: true,
          cards: {
            orderBy: {
              position: "desc",
            },
            take: 1,
            select: {
              position: true,
            },
          },
        },
      });

      if (existingSet) {
        const nextPosition = (existingSet.cards[0]?.position ?? -1) + 1;

        await tx.flashcardSet.update({
          where: {
            id: existingSet.id,
          },
          data: {
            model: generated.model,
            provider: generated.provider,
            degradedGrounding: generated.degradedGrounding,
            generationCount: {
              increment: 1,
            },
            cards: {
              create: generated.value.map((card, index) => ({
                prompt: card.prompt,
                answer: card.answer,
                position: nextPosition + index,
              })),
            },
          },
        });
      } else {
        await tx.flashcardSet.create({
          data: {
            documentId,
            title: `${documentTitle} flashcards`,
            model: generated.model,
            provider: generated.provider,
            degradedGrounding: generated.degradedGrounding,
            cards: {
              create: generated.value.map((card, index) => ({
                prompt: card.prompt,
                answer: card.answer,
                position: index,
              })),
            },
          },
        });
      }

      await recordProgressEvent(tx, {
        type: ProgressEventType.FLASHCARDS_SAVED,
        userId: appUser.id,
        documentId,
        metadata: {
          regenerated: Boolean(existingSet),
        },
      });
    });

    revalidateQuizRoutes(documentId);
    revalidatePath("/flashcards");
  } catch (error) {
    return {
      message:
        error instanceof Error && error.message
          ? error.message
          : "Flashcard generation failed. Try again in a moment.",
    };
  }

  redirect(
    `/quizzes?set=${attempt.quizSetId}&attempt=${attempt.id}&notice=remediation-flashcards-added`,
  );
}
