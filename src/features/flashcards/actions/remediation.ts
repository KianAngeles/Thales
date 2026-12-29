"use server";

import {
  ProgressEventType,
  UsageFeature,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/src/lib/db/client";
import { getErrorMessage } from "@/src/lib/errors";
import { recordProgressEvent } from "@/src/server/progress";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import {
  generateFlashcardsWithFallback,
} from "@/src/lib/ai/pipelines/document-generation";
import {
  MAX_STUDY_SET_ITEMS,
  parseQuotedCredits,
  PRICE_CHANGED_MESSAGE,
} from "@/src/features/documents/domain/study-set-size";
import { readMissedQuestions } from "@/src/features/flashcards/server/missed-questions";
import { readPreferences } from "@/src/features/settings/server/read";
import {
  revalidateQuizRoutes,
} from "@/src/features/quizzes/server/generation";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { runMetered } from "@/src/features/usage/server/meter";
import { aiNotSetUp } from "@/src/lib/ai/provider-errors";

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
  /** The new price, set only when it is above the one the student was shown. */
  quote?: number;
};

export async function generateRemediationFlashcardsAction(
  _prevState: RemediationFlashcardsFormState,
  formData: FormData,
): Promise<RemediationFlashcardsFormState> {
  const startedAt = Date.now();
  const appUser = await requireOnboardedAppUser();
  const attemptId = String(formData.get("attemptId") ?? "").trim();

  if (!attemptId) {
    return {
      message: "Attempt reference is missing.",
    };
  }

  if (!isAnyChatProviderConfigured()) {
    return { message: aiNotSetUp("flashcards").message };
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

  const missed = readMissedQuestions({
    documentTitle: document.title,
    questions: attempt.quizSet.questions,
    answers: attempt.answers,
  });

  if (!missed) {
    return {
      message: "No missed questions on this attempt — nothing to drill.",
    };
  }

  const { source, count, estimate } = missed;

  if (estimate.credits > parseQuotedCredits(formData.get("quotedCredits"))) {
    return { message: PRICE_CHANGED_MESSAGE, quote: estimate.credits };
  }

  try {
    // The button said "up to" this price, and a failure is free, saving included.
    await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        startedAt,
        feature: UsageFeature.REMEDIATION_FLASHCARDS,
        estimate,
        storeChargedCredits: true,
        waiveOnFailure: true,
      },
      async () => {
        const generated = await generateFlashcardsWithFallback(
          source,
          // Enough for a card on every missed question, and never fewer than a
          // short drill. Not limited by word count: a missed question is worth
          // a card however briefly it was written.
          Math.min(MAX_STUDY_SET_ITEMS, Math.max(MIN_DRILL_CARDS, count)),
          (await readPreferences(appUser.id)).preferredProvider,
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
                title: `${document.title} flashcards`,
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
      },
    );
  } catch (error) {
    return {
      message: getErrorMessage(
        error,
        "Flashcard generation failed. Try again in a moment.",
        "remediation flashcards",
      ),
    };
  }

  revalidateQuizRoutes(documentId);
  revalidatePath("/flashcards");
  revalidatePath("/study");

  redirect(
    `/quizzes?set=${attempt.quizSetId}&attempt=${attempt.id}&notice=remediation-flashcards-added`,
  );
}
