import { cache } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/app/_lib/prisma";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";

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
} as const;

const quizSetListSelect = {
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
  questions: {
    orderBy: {
      position: "asc",
    },
    select: {
      id: true,
    },
  },
  attempts: {
    orderBy: {
      createdAt: "desc",
    },
    take: 1,
    select: quizAttemptSummarySelect,
  },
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
} as const;

export const getQuizSetCountForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();

  return prisma.quizSet.count({
    where: {
      document: {
        userId: appUser.id,
      },
    },
  });
});

export const listQuizSetsForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();

  return prisma.quizSet.findMany({
    where: {
      document: {
        userId: appUser.id,
      },
    },
    orderBy: {
      updatedAt: "desc",
    },
    select: quizSetListSelect,
  });
});

export const listQuizSetSnapshotsForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();

  return prisma.quizSet.findMany({
    where: {
      document: {
        userId: appUser.id,
      },
    },
    orderBy: {
      updatedAt: "desc",
    },
    select: quizSetDetailSelect,
  });
});

export async function getOwnedQuizSetOrThrow(quizSetId: string) {
  const appUser = await requireOnboardedAppUser();
  const quizSet = await prisma.quizSet.findFirst({
    where: {
      id: quizSetId,
      document: {
        userId: appUser.id,
      },
    },
    select: quizSetDetailSelect,
  });

  if (!quizSet) {
    notFound();
  }

  return quizSet;
}

export function getQuizNotice(notice?: string) {
  switch (notice) {
    case "quiz-generated":
      return {
        tone: "success" as const,
        message: "Quiz generated and saved to this document.",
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

export type QuizSetSummary = Awaited<
  ReturnType<typeof listQuizSetsForCurrentUser>
>[number];

export type QuizSetSnapshot = Awaited<
  ReturnType<typeof listQuizSetSnapshotsForCurrentUser>
>[number];
