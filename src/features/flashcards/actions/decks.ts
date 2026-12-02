"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/src/lib/db/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { MAX_FLASHCARD_DECK_TITLE } from "@/src/features/flashcards/domain/limits";

// The deck's own lifecycle, which it never had.
//
// A deck was created by a generation run and destroyed by deleting the
// document it hung off. A hand-written deck has no document to carry either,
// so create, rename and delete become actions of their own.
//
// A separate file from `flashcards.ts` only because that one is already past
// 450 lines and covers a different subject — generation, review scheduling and
// the cards inside a deck. The writes stay in `actions/`, where this feature's
// other five already live, rather than moving to `server/`: that module is a
// `cache()`-wrapped read layer with no writes in it, and `createCollectionAction`
// — the closest create-a-container precedent in the repo — inlines its Prisma
// call the same way.

export type FlashcardDeckFormState = {
  message?: string;
  /** Set only on a completed write, so an inline rename form closes itself. */
  saved?: boolean;
  fieldErrors?: {
    title?: string;
  };
};

/**
 * The title, or the error to show under the field.
 *
 * Hand-rolled rather than zod: this feature uses none, and a schema for one
 * trimmed string would be the only one in it.
 */
function readDeckTitle(
  formData: FormData,
): { title: string } | { error: string } {
  const title = String(formData.get("title") ?? "").trim();

  if (title.length === 0) {
    return { error: "Give the deck a name." };
  }

  if (title.length > MAX_FLASHCARD_DECK_TITLE) {
    return {
      error: `Keep the name under ${MAX_FLASHCARD_DECK_TITLE} characters.`,
    };
  }

  return { title };
}

function readDeckId(formData: FormData) {
  return String(formData.get("flashcardSetId") ?? "").trim();
}

/** Refresh every surface that lists decks or counts their cards. */
function revalidateDeckRoutes() {
  revalidatePath("/flashcards");
  revalidatePath("/study");
  revalidatePath("/flashcards/review");
  revalidatePath("/home");
}

/**
 * Create an empty deck the student fills themselves.
 *
 * `documentId` is simply absent — the column is nullable precisely so this row
 * can exist. `model` and `provider` are null for the same reason: no model
 * wrote it. `generationCount` is 0 rather than the schema's default of 1,
 * because nothing has been generated into it and the deck view reads the count
 * to decide whether to mention runs at all.
 */
export async function createFlashcardDeckAction(
  _prevState: FlashcardDeckFormState,
  formData: FormData,
): Promise<FlashcardDeckFormState> {
  const appUser = await requireOnboardedAppUser();
  const parsed = readDeckTitle(formData);

  if ("error" in parsed) {
    return { fieldErrors: { title: parsed.error } };
  }

  const deck = await prisma.flashcardSet.create({
    data: {
      userId: appUser.id,
      title: parsed.title,
      model: null,
      provider: null,
      generationCount: 0,
    },
    select: { id: true },
  });

  revalidateDeckRoutes();

  // Straight into the card editor. An empty deck does nothing for the student
  // until it has cards in it, and sending them back to a library holding one
  // empty deck makes them find it again before they can start.
  redirect(`/flashcards?set=${deck.id}&view=edit`);
}

/**
 * Rename a deck.
 *
 * Allowed on a generated deck too. Regeneration rewrites the title back to
 * "<document> flashcards", which is a surprise worth a line of copy in the
 * editor rather than a refusal here — making the title stick is a second
 * feature with its own column.
 */
export async function renameFlashcardDeckAction(
  _prevState: FlashcardDeckFormState,
  formData: FormData,
): Promise<FlashcardDeckFormState> {
  const appUser = await requireOnboardedAppUser();
  const flashcardSetId = readDeckId(formData);

  if (!flashcardSetId) {
    return { message: "Deck reference is missing." };
  }

  const parsed = readDeckTitle(formData);

  if ("error" in parsed) {
    return { fieldErrors: { title: parsed.error } };
  }

  // `updateMany` rather than `update`, so ownership sits in the `where` and a
  // deck belonging to someone else is written to zero times instead of being
  // fetched, checked and then written.
  const { count } = await prisma.flashcardSet.updateMany({
    where: { id: flashcardSetId, userId: appUser.id },
    data: { title: parsed.title },
  });

  if (count === 0) {
    return { message: "Deck not found." };
  }

  revalidateDeckRoutes();

  return { saved: true };
}

/**
 * Delete a deck and every card in it.
 *
 * Bare `FormData` and no return value, so it can be used directly as a
 * `<form action={...}>` — the shape `deleteCollectionAction` uses. The cards go
 * with it through `Flashcard.flashcardSet onDelete: Cascade`, and their review
 * history with them, which is why the caller guards this with a confirmation
 * naming the card count.
 */
export async function deleteFlashcardDeckAction(
  formData: FormData,
): Promise<void> {
  const appUser = await requireOnboardedAppUser();
  const flashcardSetId = readDeckId(formData);

  if (!flashcardSetId) {
    return;
  }

  await prisma.flashcardSet.deleteMany({
    where: { id: flashcardSetId, userId: appUser.id },
  });

  revalidateDeckRoutes();

  // The student is standing on `?set=<id>` for a deck that is now gone; the
  // workspace would otherwise render the library behind a dead query string.
  redirect("/study");
}
