"use server";

import { DocumentIngestionStatus, ProgressEventType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/app/_lib/prisma";
import { recordProgressEvent } from "@/app/_lib/progress";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";
import { createServerSupabaseClient } from "@/app/_lib/supabase/server";
import { generateGeminiQuiz, isGeminiConfigured } from "@/app/_lib/gemini";

export type QuizGenerationFormState = {
  message?: string;
};

export type QuizAttemptFormState = {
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

  if (!isGeminiConfigured()) {
    return {
      message:
        "Gemini is not configured yet. Add GEMINI_API_KEY before generating quizzes.",
    };
  }

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId: appUser.id,
    },
    select: {
      id: true,
      title: true,
      content: true,
      ingestionStatus: true,
      storageBucket: true,
      storagePath: true,
      originalFileName: true,
      fileMimeType: true,
      summary: {
        select: {
          content: true,
        },
      },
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

  let file:
    | {
        name: string;
        mimeType: string;
        dataBase64: string;
      }
    | undefined;

  try {
    if (document.storageBucket && document.storagePath) {
      const supabase = await createServerSupabaseClient();
      const { data, error } = await supabase.storage
        .from(document.storageBucket)
        .download(document.storagePath);

      if (error || !data) {
        return {
          message:
            "The attached PDF could not be loaded for quiz generation right now.",
        };
      }

      file = {
        name: document.originalFileName || "document.pdf",
        mimeType: document.fileMimeType || "application/pdf",
        dataBase64: Buffer.from(await data.arrayBuffer()).toString("base64"),
      };
    }

    const generated = await generateGeminiQuiz({
      title: document.title,
      content: document.content,
      summary: document.summary?.content,
      file,
    });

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
            generationCount: {
              increment: 1,
            },
            questions: {
              create: generated.questions.map((question, index) => ({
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
            questions: {
              create: generated.questions.map((question, index) => ({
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

      if (file && document.ingestionStatus !== DocumentIngestionStatus.READY) {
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

  const answers: Record<string, number> = {};

  for (const question of quizSet.questions) {
    const submitted = String(formData.get(`answer-${question.id}`) ?? "").trim();
    const selectedChoice = Number.parseInt(submitted, 10);

    if (!Number.isInteger(selectedChoice) || selectedChoice < 0 || selectedChoice > 3) {
      return {
        message: "Answer every question before submitting the quiz.",
      };
    }

    answers[question.id] = selectedChoice;
  }

  const correctAnswers = quizSet.questions.filter(
    (question) => answers[question.id] === question.correctChoice,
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
