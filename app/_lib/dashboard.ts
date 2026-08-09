import { cache } from "react";
import { ProgressEventType } from "@prisma/client";
import { prisma } from "@/app/_lib/prisma";
import { readProgressEventMetadata } from "@/app/_lib/progress";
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

const recentProgressEventSelect = {
  id: true,
  type: true,
  metadata: true,
  createdAt: true,
  document: {
    select: {
      id: true,
      title: true,
    },
  },
} as const;

function getProgressEventPresentation(event: {
  type: ProgressEventType;
  metadata: unknown;
  document: {
    id: string;
    title: string;
  } | null;
}) {
  const metadata = readProgressEventMetadata(event.metadata);

  switch (event.type) {
    case ProgressEventType.SUMMARY_SAVED:
      return {
        label: metadata.regenerated ? "Summary regenerated" : "Summary generated",
        description: event.document
          ? `Saved summary on ${event.document.title}.`
          : "Saved a document summary.",
        tone: "primary" as const,
        href: event.document ? `/documents/${event.document.id}` : "/documents",
      };
    case ProgressEventType.FLASHCARDS_SAVED:
      return {
        label: metadata.regenerated
          ? "Flashcards regenerated"
          : "Flashcards generated",
        description: event.document
          ? `Saved recall cards for ${event.document.title}.`
          : "Saved a flashcard deck.",
        tone: "success" as const,
        href: event.document ? `/documents/${event.document.id}` : "/flashcards",
      };
    case ProgressEventType.QUIZ_SAVED:
      return {
        label: metadata.regenerated ? "Quiz regenerated" : "Quiz generated",
        description: event.document
          ? `Saved a quiz set for ${event.document.title}.`
          : "Saved a quiz set.",
        tone: "primary" as const,
        href: event.document ? `/documents/${event.document.id}` : "/quizzes",
      };
    case ProgressEventType.QUIZ_COMPLETED: {
      const correctAnswers = metadata.correctAnswers ?? 0;
      const totalQuestions = metadata.totalQuestions ?? 0;

      return {
        label: "Quiz completed",
        description: event.document
          ? `Finished ${event.document.title} with ${correctAnswers}/${totalQuestions} correct.`
          : `Finished a quiz with ${correctAnswers}/${totalQuestions} correct.`,
        tone: "success" as const,
        href: event.document ? `/documents/${event.document.id}` : "/quizzes",
      };
    }
    default:
      return {
        label: "Study activity saved",
        description: "A tracked study action was recorded.",
        tone: "neutral" as const,
        href: "/dashboard",
      };
  }
}

export const getDashboardSnapshotForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [
    documentCount,
    summaryCount,
    flashcardSetCount,
    quizSetCount,
    quizAttemptCount,
    dueFlashcardCount,
    progressEventCount,
    recentProgressEventCount,
    completedDocumentCount,
    recentDocuments,
    recentSummaries,
    recentFlashcardSets,
    recentQuizSets,
    recentProgressEvents,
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
    prisma.quizAttempt.count({
      where: {
        quizSet: {
          document: {
            userId: appUser.id,
          },
        },
      },
    }),
    prisma.flashcard.count({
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
    }),
    prisma.progressEvent.count({
      where: {
        userId: appUser.id,
      },
    }),
    prisma.progressEvent.count({
      where: {
        userId: appUser.id,
        createdAt: {
          gte: sevenDaysAgo,
        },
      },
    }),
    prisma.document.count({
      where: {
        userId: appUser.id,
        summary: {
          isNot: null,
        },
        flashcardSet: {
          isNot: null,
        },
        quizSet: {
          isNot: null,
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
    prisma.progressEvent.findMany({
      where: {
        userId: appUser.id,
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 6,
      select: recentProgressEventSelect,
    }),
  ]);

  return {
    counts: {
      documentCount,
      summaryCount,
      flashcardSetCount,
      quizSetCount,
      quizAttemptCount,
      dueFlashcardCount,
      progressEventCount,
      recentProgressEventCount,
      completedDocumentCount,
    },
    recentDocuments,
    recentSummaries,
    recentFlashcardSets,
    recentQuizSets,
    recentProgressEvents: recentProgressEvents.map((event) => ({
      id: event.id,
      createdAt: event.createdAt,
      ...getProgressEventPresentation(event),
    })),
  };
});
