import { cache } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/app/_lib/prisma";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";

const flashcardCardSelect = {
  id: true,
  prompt: true,
  answer: true,
  position: true,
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

export const getFlashcardSetCountForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();

  return prisma.flashcardSet.count({
    where: {
      document: {
        userId: appUser.id,
      },
    },
  });
});

export const listFlashcardSetsForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();

  return prisma.flashcardSet.findMany({
    where: {
      document: {
        userId: appUser.id,
      },
    },
    orderBy: {
      updatedAt: "desc",
    },
    select: flashcardSetSelect,
  });
});

export const getDueFlashcardCountForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();

  return prisma.flashcard.count({
    where: {
      dueAt: {
        lte: new Date(),
      },
      flashcardSet: {
        document: {
          userId: appUser.id,
        },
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
  const appUser = await requireOnboardedAppUser();

  return prisma.flashcard.findMany({
    where: {
      dueAt: {
        lte: new Date(),
      },
      flashcardSet: {
        document: {
          userId: appUser.id,
        },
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

export async function getOwnedFlashcardSetOrThrow(flashcardSetId: string) {
  const appUser = await requireOnboardedAppUser();
  const flashcardSet = await prisma.flashcardSet.findFirst({
    where: {
      id: flashcardSetId,
      document: {
        userId: appUser.id,
      },
    },
    select: flashcardSetSelect,
  });

  if (!flashcardSet) {
    notFound();
  }

  return flashcardSet;
}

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
