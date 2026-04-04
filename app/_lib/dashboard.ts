import { cache } from "react";
import { prisma } from "@/app/_lib/prisma";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";

const dashboardRecentDocumentSelect = {
  id: true,
  title: true,
  content: true,
  sourceType: true,
  originalFileName: true,
  updatedAt: true,
  summary: {
    select: {
      id: true,
      updatedAt: true,
    },
  },
  flashcardSet: {
    select: {
      id: true,
      updatedAt: true,
    },
  },
  quizSet: {
    select: {
      id: true,
      updatedAt: true,
    },
  },
} as const;

const recentSummarySelect = {
  id: true,
  updatedAt: true,
  generationCount: true,
  document: {
    select: {
      id: true,
      title: true,
      sourceType: true,
      originalFileName: true,
    },
  },
} as const;

const recentFlashcardSetSelect = {
  id: true,
  title: true,
  updatedAt: true,
  generationCount: true,
  document: {
    select: {
      id: true,
      title: true,
    },
  },
  cards: {
    select: {
      id: true,
    },
  },
} as const;

const recentQuizSetSelect = {
  id: true,
  title: true,
  updatedAt: true,
  generationCount: true,
  document: {
    select: {
      id: true,
      title: true,
    },
  },
  questions: {
    select: {
      id: true,
    },
  },
  attempts: {
    orderBy: {
      createdAt: "desc",
    },
    take: 1,
    select: {
      id: true,
      correctAnswers: true,
      totalQuestions: true,
      createdAt: true,
    },
  },
} as const;

export const getDashboardSnapshotForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();

  const [
    documentCount,
    summaryCount,
    flashcardSetCount,
    quizSetCount,
    recentDocuments,
    recentSummaries,
    recentFlashcardSets,
    recentQuizSets,
  ] = await Promise.all([
    prisma.document.count({
      where: {
        userId: appUser.id,
      },
    }),
    prisma.summary.count({
      where: {
        document: {
          userId: appUser.id,
        },
      },
    }),
    prisma.flashcardSet.count({
      where: {
        document: {
          userId: appUser.id,
        },
      },
    }),
    prisma.quizSet.count({
      where: {
        document: {
          userId: appUser.id,
        },
      },
    }),
    prisma.document.findMany({
      where: {
        userId: appUser.id,
      },
      orderBy: {
        updatedAt: "desc",
      },
      take: 4,
      select: dashboardRecentDocumentSelect,
    }),
    prisma.summary.findMany({
      where: {
        document: {
          userId: appUser.id,
        },
      },
      orderBy: {
        updatedAt: "desc",
      },
      take: 3,
      select: recentSummarySelect,
    }),
    prisma.flashcardSet.findMany({
      where: {
        document: {
          userId: appUser.id,
        },
      },
      orderBy: {
        updatedAt: "desc",
      },
      take: 3,
      select: recentFlashcardSetSelect,
    }),
    prisma.quizSet.findMany({
      where: {
        document: {
          userId: appUser.id,
        },
      },
      orderBy: {
        updatedAt: "desc",
      },
      take: 3,
      select: recentQuizSetSelect,
    }),
  ]);

  return {
    counts: {
      documentCount,
      summaryCount,
      flashcardSetCount,
      quizSetCount,
    },
    recentDocuments,
    recentSummaries,
    recentFlashcardSets,
    recentQuizSets,
  };
});
