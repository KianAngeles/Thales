import "server-only";

import { cache } from "react";
import { prisma } from "@/src/lib/db/client";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";

const quizAttemptSummarySelect = {
  id: true,
  correctAnswers: true,
  totalQuestions: true,
  createdAt: true,
} as const;

const quizAttemptDetailSelect = {
  ...quizAttemptSummarySelect,
  answers: true,
} as const;

const quizQuestionSelect = {
  id: true,
  prompt: true,
  choices: true,
  correctChoice: true,
  explanation: true,
  position: true,
  // Drives the per-question "corrected by you" marker, and — once every
  // question carries one — retires the set-level unverified-key warning.
  editedAt: true,
} as const;

const quizSetDetailSelect = {
  id: true,
  title: true,
  model: true,
  // Needed on the taking surface: an unverified answer key matters most at
  // the moment it is being learned from, not only on the document page.
  provider: true,
  degradedGrounding: true,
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
  collectionId: true,
  collection: {
    select: {
      id: true,
      name: true,
    },
  },
  sourceDocumentIds: true,
  questions: {
    orderBy: {
      position: "asc",
    },
    select: quizQuestionSelect,
  },
  attempts: {
    orderBy: {
      createdAt: "desc",
    },
    take: 20,
    select: quizAttemptDetailSelect,
  },
  // The relation above is windowed, so its length is "up to 20", not "how
  // many". The library totals every attempt a user has saved, which is a
  // different number the moment anyone sits a quiz a twenty-first time.
  _count: {
    select: {
      attempts: true,
    },
  },
} as const;

export const listQuizSetSnapshotsForCurrentUser = cache(async () => {
  // Signed-out visitors browse this surface read-only, so it returns
  // empty rather than redirecting.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return [];
  }

  return prisma.quizSet.findMany({
    where: {
      userId: appUser.id,
    },
    orderBy: {
      updatedAt: "desc",
    },
    select: quizSetDetailSelect,
  });
});

export function getQuizNotice(notice?: string) {
  switch (notice) {
    case "quiz-generated":
      return {
        tone: "success" as const,
        message: "Quiz generated and saved to this document.",
      };
    case "collection-quiz-generated":
      return {
        tone: "success" as const,
        message:
          "Collection quiz generated from every document in the collection.",
      };
    case "collection-quiz-regenerated":
      return {
        tone: "success" as const,
        message: "Collection quiz regenerated from the collection's documents.",
      };
    case "quiz-regenerated":
      return {
        tone: "success" as const,
        message: "Quiz regenerated and saved.",
      };
    case "quiz-submitted":
      return {
        tone: "success" as const,
        message: "Quiz submitted. Review the score and explanations below.",
      };
    case "remediation-flashcards-added":
      return {
        tone: "success" as const,
        message:
          "Flashcards created from your missed questions. Open Flashcards to review them.",
      };
    default:
      return undefined;
  }
}

export type QuizSetSnapshot = Awaited<
  ReturnType<typeof listQuizSetSnapshotsForCurrentUser>
>[number];
