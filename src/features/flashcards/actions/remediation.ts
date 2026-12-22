"use server";

import {
  DocumentExtractionStatus,
  ProgressEventType,
  UsageFeature,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/src/lib/db/client";
import { getErrorMessage } from "@/src/lib/errors";
import {
  normalizeStoredAnswers,
} from "@/src/features/quizzes/domain/answers";
import { recordProgressEvent } from "@/src/server/progress";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import {
  generateFlashcardsWithFallback,
} from "@/src/lib/ai/pipelines/document-generation";
import { MAX_STUDY_SET_ITEMS } from "@/src/features/documents/domain/study-set-size";
import { readPreferences } from "@/src/features/settings/server/read";
import {
  revalidateQuizRoutes,
} from "@/src/features/quizzes/server/generation";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { estimateGeneration } from "@/src/features/usage/domain/estimates";
import { runMetered } from "@/src/features/usage/server/meter";

// Building a remediation deck from the questions a student keeps getting wrong.
//
// It lived in the quiz actions because weak spots are computed from quiz
// attempts, but what it produces is a flashcard set: it writes FlashcardSet and
// Flashcard rows and sends the student to /flashcards. Quiz data is its input,
// not its subject.

/** The size of a drill deck when fewer questions than this were missed. */
const MIN_DRILL_CARDS = 8;

export type RemediationFlashcardsFormState = {
  message?: string;
};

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
    // Built from the questions the student got wrong, so there is no
    // document behind it: the synthetic source is the whole prompt.
    const { value: generated } = await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        feature: UsageFeature.REMEDIATION_FLASHCARDS,
        estimate: estimateGeneration({
          documents: [syntheticSource],
          structured: true,
        }),
      },
      async () =>
        generateFlashcardsWithFallback(
          syntheticSource,
          // Enough for a card on every missed question, and never fewer than a
          // short drill. Not limited by word count: a missed question is worth
          // a card however briefly it was written.
          Math.min(MAX_STUDY_SET_ITEMS, Math.max(MIN_DRILL_CARDS, missedQuestions.length)),
          (await readPreferences(appUser.id)).preferredProvider,
        ),
    );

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
    revalidatePath("/study");
  } catch (error) {
    return {
      message: getErrorMessage(
        error,
        "Flashcard generation failed. Try again in a moment.",
        "remediation flashcards",
      ),
    };
  }

  redirect(
    `/quizzes?set=${attempt.quizSetId}&attempt=${attempt.id}&notice=remediation-flashcards-added`,
  );
}
