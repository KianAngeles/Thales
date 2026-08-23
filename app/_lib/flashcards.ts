import { cache } from "react";
import { prisma } from "@/app/_lib/prisma";
import { getOptionalOnboardedAppUser } from "@/app/_lib/auth/session";

const flashcardCardSelect = {
  id: true,
  prompt: true,
  answer: true,
  position: true,
  editedAt: true,
} as const;

const flashcardSetSelect = {
  id: true,
  title: true,
  model: true,
  generationCount: true,
  createdAt: true,
  updatedAt: true,
  documentId: true,
  document: {
    select: {
      id: true,
      title: true,
      updatedAt: true,
    },
  },
  cards: {
    orderBy: {
      position: "asc",
    },
    select: flashcardCardSelect,
  },
} as const;

export const listFlashcardSetsForCurrentUser = cache(async () => {
  // Signed-out visitors browse this surface read-only, so it returns
  // empty rather than redirecting.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return [];
  }

  return prisma.flashcardSet.findMany({
    where: {
      userId: appUser.id,
    },
    orderBy: {
      updatedAt: "desc",
    },
    select: flashcardSetSelect,
  });
});

export const getDueFlashcardCountForCurrentUser = cache(async () => {
  // Signed-out visitors browse this surface read-only, so it returns
  // empty rather than redirecting.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return 0;
  }

  return prisma.flashcard.count({
    where: {
      dueAt: {
        lte: new Date(),
      },
      flashcardSet: {
        userId: appUser.id,
      },
    },
  });
});

const dueFlashcardSelect = {
  id: true,
  prompt: true,
  answer: true,
  flashcardSetId: true,
  flashcardSet: {
    select: {
      document: {
        select: {
          id: true,
          title: true,
        },
      },
    },
  },
} as const;

export const listDueFlashcardsForCurrentUser = cache(async (limit = 40) => {
  // Signed-out visitors browse this surface read-only, so it returns
  // empty rather than redirecting.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return [];
  }

  return prisma.flashcard.findMany({
    where: {
      dueAt: {
        lte: new Date(),
      },
      flashcardSet: {
        userId: appUser.id,
      },
    },
    orderBy: {
      dueAt: "asc",
    },
    take: limit,
    select: dueFlashcardSelect,
  });
});

export type DueFlashcard = Awaited<
  ReturnType<typeof listDueFlashcardsForCurrentUser>
>[number];

export type FlashcardSetSnapshot = Awaited<
  ReturnType<typeof listFlashcardSetsForCurrentUser>
>[number];

export function getFlashcardNotice(notice?: string) {
  switch (notice) {
    case "flashcards-generated":
      return {
        tone: "success" as const,
        message: "Flashcards generated and saved to this document.",
      };
    case "flashcards-regenerated":
      return {
        tone: "success" as const,
        message: "Flashcards regenerated and saved.",
      };
    default:
      return undefined;
  }
}
