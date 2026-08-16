"use server";

import { DocumentIngestionStatus, ProgressEventType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/app/_lib/prisma";
import {
  recordFlashcardReviewActivity,
  recordProgressEvent,
} from "@/app/_lib/progress";
import { resolveTimeZone } from "@/app/_lib/time-zone";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";
import { createServerSupabaseClient } from "@/app/_lib/supabase/server";
import { generateFlashcardsWithFallback } from "@/app/_lib/ai/document-generation";
import { isAnyChatProviderConfigured } from "@/app/_lib/ai/study-partner-chain";
import {
  buildDocumentGroundingContext,
  documentGroundingSelect,
} from "@/app/_lib/document-grounding";
import { scheduleNextReview, type ReviewRating } from "@/app/_lib/spaced-repetition";

export type FlashcardFormState = {
  message?: string;
};

function revalidateFlashcardRoutes(documentId: string) {
  revalidatePath("/dashboard");
  revalidatePath("/documents");
  revalidatePath(`/documents/${documentId}`);
  revalidatePath("/flashcards");
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return "Flashcard generation failed. Try again in a moment.";
}

export async function generateFlashcardsAction(
  _prevState: FlashcardFormState,
  formData: FormData,
): Promise<FlashcardFormState> {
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
        "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before generating flashcards.",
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
      flashcardSet: {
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
      message: "Add source content or upload a PDF before generating flashcards.",
    };
  }

  try {
    const source = await buildDocumentGroundingContext(
      document,
      await createServerSupabaseClient(),
    );
    const generated = await generateFlashcardsWithFallback(source);

    await prisma.$transaction(async (tx) => {
      const existingSet = await tx.flashcardSet.findUnique({
        where: {
          documentId: document.id,
        },
        select: {
          id: true,
        },
      });

      if (existingSet) {
        await tx.flashcard.deleteMany({
          where: {
            flashcardSetId: existingSet.id,
          },
        });

        await tx.flashcardSet.update({
          where: {
            id: existingSet.id,
          },
          data: {
            title: `${document.title} flashcards`,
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
                position: index,
              })),
            },
          },
        });
      } else {
        await tx.flashcardSet.create({
          data: {
            documentId: document.id,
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
        type: ProgressEventType.FLASHCARDS_SAVED,
        userId: appUser.id,
        documentId: document.id,
        metadata: {
          regenerated: Boolean(document.flashcardSet),
        },
      });
    });
  } catch (error) {
    return {
      message: getErrorMessage(error),
    };
  }

  revalidateFlashcardRoutes(document.id);
  redirect(
    `/documents/${document.id}?notice=${document.flashcardSet ? "flashcards-regenerated" : "flashcards-generated"}`,
  );
}

export async function submitFlashcardReviewAction(
  flashcardId: string,
  rating: ReviewRating,
): Promise<{ success: boolean }> {
  const appUser = await requireOnboardedAppUser();

  const flashcard = await prisma.flashcard.findFirst({
    where: {
      id: flashcardId,
      flashcardSet: {
        document: {
          userId: appUser.id,
        },
      },
    },
    select: {
      id: true,
      intervalDays: true,
      easeFactor: true,
      repetitions: true,
    },
  });

  if (!flashcard) {
    return { success: false };
  }

  const next = scheduleNextReview(flashcard, rating);

  await prisma.$transaction(async (tx) => {
    await tx.flashcard.update({
      where: {
        id: flashcard.id,
      },
      data: {
        dueAt: next.dueAt,
        intervalDays: next.intervalDays,
        easeFactor: next.easeFactor,
        repetitions: next.repetitions,
        lastReviewedAt: new Date(),
      },
    });

    // Reviewing is the daily habit the study streak is meant to reward, so it
    // has to leave a trace the dashboard can count. Card scheduling alone
    // never did — it only ever keeps the most recent review.
    await recordFlashcardReviewActivity(tx, {
      userId: appUser.id,
      timeZone: resolveTimeZone(appUser.timeZone),
    });
  });

  revalidatePath("/flashcards");
  revalidatePath("/flashcards/review");
  revalidatePath("/dashboard");

  return { success: true };
}
