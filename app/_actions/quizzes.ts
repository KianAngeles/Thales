"use server";

import {
  DocumentExtractionStatus,
  DocumentIngestionStatus,
  DocumentOrigin,
  Prisma,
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
import {
  buildCollectionGroundingContext,
  collectionSourceSelect,
} from "@/app/_lib/ai/collection-grounding";
import {
  MAX_COLLECTION_DOCUMENTS,
  MIN_COLLECTION_DOCUMENTS,
} from "@/app/_lib/collection-study-limits";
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

// documentId is optional because a collection quiz has no document page to
// revalidate — passing null must not produce a "/documents/null" path.
function revalidateQuizRoutes(documentId: string | null) {
  revalidatePath("/dashboard");
  revalidatePath("/documents");

  if (documentId) {
    revalidatePath(`/documents/${documentId}`);
  }

  revalidatePath("/quizzes");
  // Submitting an attempt is what changes a weak spot, and regenerating a
  // quiz empties it — both would otherwise leave this page stale.
  revalidatePath("/quizzes/weak-spots");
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
            userId: appUser.id,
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

/**
 * One quiz spanning every document in a collection. Deliberately the same
 * generation chain, grading, attempt history and score trends as a
 * per-document quiz — only the grounding differs, so nothing downstream has
 * to know where the questions came from.
 */
export async function generateCollectionQuizAction(
  _prevState: QuizGenerationFormState,
  formData: FormData,
): Promise<QuizGenerationFormState> {
  const appUser = await requireOnboardedAppUser();
  const collectionId = String(formData.get("collectionId") ?? "").trim();

  if (!collectionId) {
    return {
      message: "Collection reference is missing.",
    };
  }

  if (!isAnyChatProviderConfigured()) {
    return {
      message:
        "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before generating a quiz.",
    };
  }

  const collection = await prisma.collection.findFirst({
    where: {
      id: collectionId,
      userId: appUser.id,
    },
    select: {
      id: true,
      name: true,
      quizSet: {
        select: {
          id: true,
        },
      },
      documents: {
        // Chat attachments live in the library's document table but are not
        // part of it, so they must not silently pad a collection quiz.
        where: {
          origin: DocumentOrigin.LIBRARY,
        },
        orderBy: {
          updatedAt: "desc",
        },
        take: MAX_COLLECTION_DOCUMENTS,
        select: collectionSourceSelect,
      },
    },
  });

  if (!collection) {
    return {
      message: "Collection not found.",
    };
  }

  if (collection.documents.length < MIN_COLLECTION_DOCUMENTS) {
    return {
      message: `A collection quiz needs at least ${MIN_COLLECTION_DOCUMENTS} documents. Add another document to "${collection.name}" first.`,
    };
  }

  const hadQuiz = Boolean(collection.quizSet);
  let quizSetId: string;

  try {
    const grounding = await buildCollectionGroundingContext(
      collection,
      collection.documents,
      await createServerSupabaseClient(),
    );

    // Refusing beats quietly generating a "collection" quiz that only saw
    // half the collection.
    if (grounding.used.length < MIN_COLLECTION_DOCUMENTS) {
      const unreadable = grounding.skipped
        .map((document) => `"${document.title}"`)
        .join(", ");

      return {
        message: unreadable
          ? `No readable text could be pulled from ${unreadable}, which leaves too little to build a collection quiz from. Scanned PDFs need a text-based version.`
          : "There is not enough readable material in this collection to build a quiz yet.",
      };
    }

    const generated = await generateQuizWithFallback(grounding.source);

    quizSetId = await prisma.$transaction(async (tx) => {
      const existingSet = await tx.quizSet.findUnique({
        where: {
          collectionId: collection.id,
        },
        select: {
          id: true,
        },
      });

      const quizFields = {
        title: `${collection.name} collection quiz`,
        model: generated.model,
        provider: generated.provider,
        degradedGrounding: generated.degradedGrounding,
        sourceDocumentIds: grounding.used.map((document) => document.id),
        questions: {
          create: generated.value.map((question, index) => ({
            prompt: question.prompt,
            choices: question.choices,
            correctChoice: question.correctChoice,
            explanation: question.explanation,
            position: index,
          })),
        },
      };

      let setId: string;

      if (existingSet) {
        // An attempt's answers are keyed by question id, so replacing the
        // questions makes the old scores meaningless. Same trade the
        // per-document path already makes on regenerate.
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
            ...quizFields,
            generationCount: {
              increment: 1,
            },
          },
        });

        setId = existingSet.id;
      } else {
        const created = await tx.quizSet.create({
          data: {
            collectionId: collection.id,
            userId: appUser.id,
            ...quizFields,
          },
          select: {
            id: true,
          },
        });

        setId = created.id;
      }

      await recordProgressEvent(tx, {
        type: ProgressEventType.QUIZ_SAVED,
        userId: appUser.id,
        documentId: null,
        metadata: {
          regenerated: hadQuiz,
          collectionName: collection.name,
        },
      });

      return setId;
    });
  } catch (error) {
    // findUnique-then-create is not atomic under READ COMMITTED, so a
    // double-click can race to the unique index on collectionId.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return {
        message: "A quiz for this collection is already being generated.",
      };
    }

    return {
      message: getErrorMessage(error),
    };
  }

  revalidateQuizRoutes(null);
  redirect(
    `/quizzes?set=${quizSetId}&notice=${hadQuiz ? "collection-quiz-regenerated" : "collection-quiz-generated"}`,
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
      message:
        error instanceof Error && error.message
          ? error.message
          : "Quiz submission failed. Try again in a moment.",
    };
  }

  revalidateQuizRoutes(quizSet.documentId);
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
        userId: appUser.id,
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

  const documentId = attempt.quizSet.documentId;
  const document = attempt.quizSet.document;

  // Remediation cards are appended to the source document's own deck, and a
  // FlashcardSet is still strictly one-per-document — so a collection quiz
  // has nowhere to put them. The button is hidden for these in the UI; this
  // is the server-side half of that.
  if (!documentId || !document) {
    return {
      message:
        "Remediation flashcards are only available for quizzes generated from a single document.",
    };
  }

  const answerMap = normalizeStoredAnswers(attempt.answers);
  // A right answer the student admits they guessed is a gap the score cannot
  // see, so it earns a card alongside the ones they got wrong. An unanswered
  // question is neither — see wasAsked.
  const missedQuestions = attempt.quizSet.questions.filter((question) => {
    const answer = answerMap[question.id];

    if (!answer) {
      return false;
    }

    return (
      answer.choice !== question.correctChoice || answer.confidence === "guessed"
    );
  });

  if (missedQuestions.length === 0) {
    return {
      message: "No missed questions on this attempt — nothing to drill.",
    };
  }

  const documentTitle = document.title;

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
            userId: appUser.id,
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
