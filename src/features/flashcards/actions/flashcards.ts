"use server";

import { UsageFeature } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { needsGemini } from "@/src/lib/ai/turn-attempts";
import { prisma } from "@/src/lib/db/client";
import { recordFlashcardReviewActivity } from "@/src/server/progress";
import { resolveTimeZone } from "@/src/lib/time/zone";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { buildDocumentGroundingContext } from "@/src/features/documents/server/grounding";
import {
  flashcardGenerationDocumentSelect,
  generateAndSaveDocumentFlashcards,
  getFlashcardSourceBlocker,
  revalidateFlashcardRoutes,
} from "@/src/features/flashcards/server/generation";
import {
  INITIAL_SCHEDULE_STATE,
  isReviewRating,
  scheduleNextReview,
  type ReviewRating,
} from "@/src/features/flashcards/domain/spaced-repetition";
import {
  CHOOSE_COUNT_MESSAGE,
  parseQuotedCredits,
  parseStudySetCount,
  PRICE_CHANGED_MESSAGE,
} from "@/src/features/documents/domain/study-set-size";
import { estimateStudySet, studySourceSize } from "@/src/features/usage/domain/estimates";
import { runMetered } from "@/src/features/usage/server/meter";
import { getErrorMessage } from "@/src/lib/errors";
import { aiNotSetUp } from "@/src/lib/ai/provider-errors";

export type FlashcardFormState = {
  message?: string;
  /** The new price, set only when it is above the one the student was shown. */
  quote?: number;
};

export async function generateFlashcardsAction(
  _prevState: FlashcardFormState,
  formData: FormData,
): Promise<FlashcardFormState> {
  const startedAt = Date.now();
  const appUser = await requireOnboardedAppUser();
  const documentId = String(formData.get("documentId") ?? "").trim();

  if (!documentId) {
    return {
      message: "Document reference is missing.",
    };
  }

  const count = parseStudySetCount(formData.get("count"));

  if (count === null) {
    return { message: CHOOSE_COUNT_MESSAGE };
  }

  if (!isAnyChatProviderConfigured()) {
    return { message: aiNotSetUp("flashcards").message };
  }

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId: appUser.id,
    },
    select: flashcardGenerationDocumentSelect,
  });

  if (!document) {
    return {
      message: "Document not found.",
    };
  }

  const blocker = getFlashcardSourceBlocker(document);

  if (blocker) {
    return {
      message: blocker,
    };
  }

  const hadFlashcards = Boolean(document.flashcardSet);
  let cardCount: number;

  try {
    const supabase = await createServerSupabaseClient();
    const source = await buildDocumentGroundingContext(document, supabase);

    const estimate = estimateStudySet({
      size: studySourceSize([source]),
      kind: "flashcards",
      count,
    });

    if (estimate.credits > parseQuotedCredits(formData.get("quotedCredits"))) {
      return { message: PRICE_CHANGED_MESSAGE, quote: estimate.credits };
    }

    // The button said "up to" this price, and a failure is free.
    const { value: saved } = await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        startedAt,
        feature: UsageFeature.FLASHCARDS,
        estimate,
        storeChargedCredits: true,
        waiveOnFailure: true,
        needsGemini: needsGemini(source),
      },
      () =>
        generateAndSaveDocumentFlashcards({
          userId: appUser.id,
          document,
          supabase,
          count,
          source,
        }),
    );
    cardCount = saved.cardCount;
  } catch (error) {
    return {
      message: getErrorMessage(
        error,
        "Flashcard generation failed. Try again in a moment.",
        "flashcard generation",
      ),
    };
  }

  revalidateFlashcardRoutes(document.id);
  redirect(
    `/documents/${document.id}?view=flashcards&notice=${hadFlashcards ? "flashcards-regenerated" : "flashcards-generated"}${cardCount < count ? `&asked=${count}` : ""}`,
  );
}

export async function submitFlashcardReviewAction(
  flashcardId: string,
  rating: ReviewRating,
): Promise<{ success: boolean }> {
  const appUser = await requireOnboardedAppUser();

  // Server Action parameters arrive over HTTP; the TypeScript signature only
  // protects in-repo callers. Refuse forged values before scheduling or Prisma
  // can receive undefined/NaN values derived from an unknown rating.
  if (
    typeof flashcardId !== "string" ||
    flashcardId.trim().length === 0 ||
    flashcardId.length > 64 ||
    !isReviewRating(rating)
  ) {
    return { success: false };
  }

  const flashcard = await prisma.flashcard.findFirst({
    where: {
      id: flashcardId,
      // Through the deck's own owner, not through its document's. The two were
      // equivalent while every deck had a document; a hand-written deck has
      // none, and the nested form matched no row — so a real card the user owns
      // returned `{ success: false }` and the review was dropped. Every other
      // action in this file already scopes it this way.
      flashcardSet: {
        userId: appUser.id,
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
  revalidatePath("/study");
  revalidatePath("/flashcards/review");
  revalidatePath("/home");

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
    revalidatePath("/study");
    revalidatePath("/flashcards/review");
    revalidatePath("/home");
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
    return {
      message: getErrorMessage(
        error,
        "Flashcard generation failed. Try again in a moment.",
        "flashcard regeneration",
      ),
    };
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
