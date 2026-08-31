"use server";

import {
  DocumentIngestionStatus,
  ProgressEventType,
  UsageFeature,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/src/lib/db/client";
import {
  recordFlashcardReviewActivity,
  recordProgressEvent,
} from "@/src/server/progress";
import { resolveTimeZone } from "@/src/lib/time/zone";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { generateFlashcardsWithFallback } from "@/src/lib/ai/pipelines/document-generation";
import { readPreferences } from "@/src/features/settings/server/read";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import {
  buildDocumentGroundingContext,
  documentGroundingSelect,
} from "@/src/features/documents/server/grounding";
import {
  INITIAL_SCHEDULE_STATE,
  scheduleNextReview,
  type ReviewRating,
} from "@/src/features/flashcards/domain/spaced-repetition";
import { estimateGeneration } from "@/src/features/usage/domain/estimates";
import { isUsageLimitError, runMetered } from "@/src/features/usage/server/meter";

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
  if (isUsageLimitError(error)) {
    return error.message;
  }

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
    const { value: generated } = await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        feature: UsageFeature.FLASHCARDS,
        estimate: estimateGeneration({ documents: [source], structured: true }),
      },
      async () =>
        generateFlashcardsWithFallback(
          source,
          (await readPreferences(appUser.id)).preferredProvider,
        ),
    );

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
      lastReviewedAt: true,
    },
  });

  if (!flashcard) {
    return { success: false };
  }

  const next = scheduleNextReview(flashcard, rating);
  const reviewedAt = new Date();
  const isFirstReview = flashcard.lastReviewedAt === null;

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
        lastReviewedAt: reviewedAt,
        // Stamped on the review that introduces the card and never moved
        // after, which is what makes `newCardsPerDay` a daily allowance
        // instead of a per-queue one. Conditional rather than
        // `firstReviewedAt ?? reviewedAt`: a card studied for months before
        // this column existed has no first review recorded, and backfilling
        // today would spend one of today's new-card slots on old material.
        firstReviewedAt: isFirstReview ? reviewedAt : undefined,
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

export type FlashcardResetFormState = {
  message?: string;
  /** Set only on a completed reset, so the row can report what it did. */
  resetCount?: number;
};

/**
 * Send every card back to its first review.
 *
 * Scoped through the deck's owner rather than taking an id, because this is
 * the one flashcard action with no target to check: it is deliberately every
 * card the user has. Deck content is untouched — only the five SM-2 columns
 * are written, so prompts, answers, and hand edits all survive.
 */
export async function resetFlashcardSchedulingAction(): Promise<FlashcardResetFormState> {
  const appUser = await requireOnboardedAppUser();

  try {
    const { count } = await prisma.flashcard.updateMany({
      where: {
        flashcardSet: {
          userId: appUser.id,
        },
      },
      data: {
        // Due now rather than at some future date: a reset is a request to
        // start over today, not to be told to come back tomorrow.
        dueAt: new Date(),
        ...INITIAL_SCHEDULE_STATE,
        lastReviewedAt: null,
        // Cleared with the rest, so a reset deck is genuinely new again and
        // meters back in at `newCardsPerDay` instead of arriving all at once.
        firstReviewedAt: null,
      },
    });

    revalidatePath("/flashcards");
    revalidatePath("/flashcards/review");
    revalidatePath("/dashboard");
    revalidatePath("/settings");

    return { resetCount: count };
  } catch {
    return { message: "Could not reset scheduling. Try again in a moment." };
  }
}

// --- Hand-editing a saved deck -------------------------------------------
//
// Regenerating is the only other way to change a card, and it deletes every
// row in the deck — taking each card's SM-2 schedule with it. So a single
// wrong card used to cost either the correction or weeks of review history.
// These actions change one card at a time and never touch the scheduling
// columns.

const MAX_FLASHCARD_PROMPT = 500;
const MAX_FLASHCARD_ANSWER = 2000;

export type FlashcardEditFormState = {
  message?: string;
  /** Set only on a completed write, so the form knows to close itself.
   *  A bare `{}` cannot say that: it is also the initial state. */
  saved?: boolean;
  fieldErrors?: {
    prompt?: string;
    answer?: string;
  };
};

function readFlashcardFields(formData: FormData) {
  const prompt = String(formData.get("prompt") ?? "").trim();
  const answer = String(formData.get("answer") ?? "").trim();
  const fieldErrors: NonNullable<FlashcardEditFormState["fieldErrors"]> = {};

  if (!prompt) {
    fieldErrors.prompt = "Add a prompt.";
  } else if (prompt.length > MAX_FLASHCARD_PROMPT) {
    fieldErrors.prompt = `Keep the prompt under ${MAX_FLASHCARD_PROMPT} characters.`;
  }

  if (!answer) {
    fieldErrors.answer = "Add an answer.";
  } else if (answer.length > MAX_FLASHCARD_ANSWER) {
    fieldErrors.answer = `Keep the answer under ${MAX_FLASHCARD_ANSWER} characters.`;
  }

  return {
    prompt,
    answer,
    fieldErrors: Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined,
  };
}

export async function updateFlashcardAction(
  _prevState: FlashcardEditFormState,
  formData: FormData,
): Promise<FlashcardEditFormState> {
  const appUser = await requireOnboardedAppUser();
  const flashcardId = String(formData.get("flashcardId") ?? "").trim();

  if (!flashcardId) {
    return { message: "Card reference is missing." };
  }

  const { prompt, answer, fieldErrors } = readFlashcardFields(formData);

  if (fieldErrors) {
    return { fieldErrors };
  }

  // Ownership is checked through the set rather than trusting the posted id:
  // a Server Action is reachable by direct POST, not only through the UI.
  const flashcard = await prisma.flashcard.findFirst({
    where: {
      id: flashcardId,
      flashcardSet: {
        userId: appUser.id,
      },
    },
    select: {
      id: true,
      flashcardSet: {
        select: {
          documentId: true,
        },
      },
    },
  });

  if (!flashcard) {
    return { message: "Card not found." };
  }

  await prisma.flashcard.update({
    where: {
      id: flashcard.id,
    },
    data: {
      prompt,
      answer,
      editedAt: new Date(),
    },
  });

  revalidateFlashcardRoutes(flashcard.flashcardSet.documentId);
  revalidatePath("/flashcards/review");

  return { saved: true };
}

export async function createFlashcardAction(
  _prevState: FlashcardEditFormState,
  formData: FormData,
): Promise<FlashcardEditFormState> {
  const appUser = await requireOnboardedAppUser();
  const flashcardSetId = String(formData.get("flashcardSetId") ?? "").trim();

  if (!flashcardSetId) {
    return { message: "Deck reference is missing." };
  }

  const { prompt, answer, fieldErrors } = readFlashcardFields(formData);

  if (fieldErrors) {
    return { fieldErrors };
  }

  const flashcardSet = await prisma.flashcardSet.findFirst({
    where: {
      id: flashcardSetId,
      userId: appUser.id,
    },
    select: {
      id: true,
      documentId: true,
    },
  });

  if (!flashcardSet) {
    return { message: "Deck not found." };
  }

  try {
    await prisma.$transaction(async (tx) => {
      // `position` is unique per set, so the next slot has to come from the
      // current maximum rather than from the card count — deleting a card
      // leaves a gap, and counting would collide with an existing row.
      const highest = await tx.flashcard.aggregate({
        where: {
          flashcardSetId: flashcardSet.id,
        },
        _max: {
          position: true,
        },
      });

      await tx.flashcard.create({
        data: {
          flashcardSetId: flashcardSet.id,
          prompt,
          answer,
          position: (highest._max.position ?? -1) + 1,
          editedAt: new Date(),
        },
      });
    });
  } catch (error) {
    return { message: getErrorMessage(error) };
  }

  revalidateFlashcardRoutes(flashcardSet.documentId);
  revalidatePath("/flashcards/review");

  return { saved: true };
}

export async function deleteFlashcardAction(
  _prevState: FlashcardEditFormState,
  formData: FormData,
): Promise<FlashcardEditFormState> {
  const appUser = await requireOnboardedAppUser();
  const flashcardId = String(formData.get("flashcardId") ?? "").trim();

  if (!flashcardId) {
    return { message: "Card reference is missing." };
  }

  const flashcard = await prisma.flashcard.findFirst({
    where: {
      id: flashcardId,
      flashcardSet: {
        userId: appUser.id,
      },
    },
    select: {
      id: true,
      flashcardSet: {
        select: {
          documentId: true,
        },
      },
    },
  });

  if (!flashcard) {
    return { message: "Card not found." };
  }

  // Remaining cards keep their positions. The gap is harmless — every read
  // orders by position rather than assuming it is dense — and renumbering
  // would rewrite rows the user did not touch.
  await prisma.flashcard.delete({
    where: {
      id: flashcard.id,
    },
  });

  revalidateFlashcardRoutes(flashcard.flashcardSet.documentId);
  revalidatePath("/flashcards/review");

  return { saved: true };
}
