import "server-only";

import { cache } from "react";
import {
  DocumentExtractionStatus,
  DocumentIngestionStatus,
  DocumentOrigin,
  DocumentSourceType,
} from "@prisma/client";
import { notFound } from "next/navigation";
import { prisma } from "@/src/lib/db/client";
import {
  getOptionalOnboardedAppUser,
  requireOnboardedAppUser,
} from "@/src/server/auth/session";

const documentListSelect = {
  id: true,
  title: true,
  content: true,
  sourceType: true,
  ingestionStatus: true,
  storageBucket: true,
  storagePath: true,
  originalFileName: true,
  fileMimeType: true,
  fileSizeBytes: true,
  createdAt: true,
  updatedAt: true,
  collectionId: true,
  collection: {
    select: {
      id: true,
      name: true,
    },
  },
} as const;

const summarySelect = {
  id: true,
  content: true,
  model: true,
  provider: true,
  degradedGrounding: true,
  generationCount: true,
  editedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

const flashcardSelect = {
  id: true,
  prompt: true,
  answer: true,
  position: true,
  editedAt: true,
  // The document page counts what is due and what is mastered, and when this
  // document was last studied, from the cards themselves.
  dueAt: true,
  intervalDays: true,
  lastReviewedAt: true,
} as const;

const flashcardSetSelect = {
  id: true,
  title: true,
  model: true,
  provider: true,
  degradedGrounding: true,
  generationCount: true,
  createdAt: true,
  updatedAt: true,
  cards: {
    orderBy: {
      position: "asc",
    },
    select: flashcardSelect,
  },
} as const;

const quizAttemptSummarySelect = {
  id: true,
  correctAnswers: true,
  totalQuestions: true,
  createdAt: true,
} as const;

const quizQuestionSelect = {
  id: true,
  prompt: true,
  choices: true,
  correctChoice: true,
  explanation: true,
  position: true,
  // The document page shows the same unverified-key warning the quiz surface
  // does, so it needs the same signal for retiring it.
  editedAt: true,
} as const;

const quizSetSelect = {
  id: true,
  title: true,
  model: true,
  provider: true,
  degradedGrounding: true,
  generationCount: true,
  createdAt: true,
  updatedAt: true,
  questions: {
    orderBy: {
      position: "asc",
    },
    select: quizQuestionSelect,
  },
  // Newest first, so attempts[0] stays "the last attempt" for the study
  // state. The page also draws the score line and counts tries from these;
  // capped so a quiz retaken every day for a year cannot bloat the page.
  attempts: {
    orderBy: {
      createdAt: "desc",
    },
    take: 50,
    select: quizAttemptSummarySelect,
  },
  // Replacing the quiz deletes every attempt, not just the ones loaded here.
  _count: {
    select: {
      attempts: true,
    },
  },
} as const;

const documentDetailSelect = {
  ...documentListSelect,
  // Read by getDocumentStudyState, which the detail page's sidebar uses to
  // answer "what should I do next on this document" the same way the library
  // list answers it for every row.
  extractionStatus: true,
  // The Original tab shows the text the models read.
  extractedText: true,
  // For the prices on the page.
  pageCount: true,
  summary: {
    select: summarySelect,
  },
  flashcardSet: {
    select: flashcardSetSelect,
  },
  quizSet: {
    select: quizSetSelect,
  },
} as const;

// The library list needs more than file metadata: what a student wants to
// know at a glance is how far along each document is, not when it was
// uploaded.
const documentLibrarySelect = {
  ...documentListSelect,
  extractionStatus: true,
  summary: {
    select: {
      id: true,
    },
  },
  flashcardSet: {
    select: {
      id: true,
      _count: {
        select: {
          cards: true,
        },
      },
    },
  },
  quizSet: {
    select: {
      id: true,
      _count: {
        select: {
          questions: true,
        },
      },
      attempts: {
        orderBy: {
          createdAt: "desc",
        },
        take: 1,
        select: {
          correctAnswers: true,
          totalQuestions: true,
          createdAt: true,
        },
      },
    },
  },
} as const;

const DOCUMENT_LIBRARY_PAGE_SIZE = 50;

export const listDocumentPageForCurrentUser = cache(async (cursor?: string) => {
  // Signed-out visitors browse this surface read-only, so it returns
  // empty rather than redirecting.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return { items: [], nextCursor: null };
  }

  const documents = await prisma.document.findMany({
    where: {
      userId: appUser.id,
      // A PDF dropped into a chat is a passing reference, not something the
      // student chose to keep. It stays reachable from the conversation that
      // used it, and is promoted to the library if they upload it here.
      origin: DocumentOrigin.LIBRARY,
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: DOCUMENT_LIBRARY_PAGE_SIZE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: documentLibrarySelect,
  });

  const hasMore = documents.length > DOCUMENT_LIBRARY_PAGE_SIZE;
  const items = documents.slice(0, DOCUMENT_LIBRARY_PAGE_SIZE);

  return {
    items,
    nextCursor: hasMore ? items.at(-1)?.id ?? null : null,
  };
});

export const listDocumentsForCurrentUser = cache(
  async () => (await listDocumentPageForCurrentUser()).items,
);

export type DocumentLibraryItem = Awaited<
  ReturnType<typeof listDocumentsForCurrentUser>
>[number];

export type DocumentStudyState = {
  hasSummary: boolean;
  flashcardCount: number;
  quizQuestionCount: number;
  lastScorePercent: number | null;
  lastQuizAt: Date | null;
  /** Scanned or image-only: only Gemini can read this file's contents. */
  needsGeminiToRead: boolean;
  completedSteps: number;
  totalSteps: number;
  nextAction: string;
};

/**
 * Only the fields the study state actually reads, so callers that select a
 * narrower slice of a document can use it without inventing the rest.
 * DocumentLibraryItem satisfies this structurally.
 */
export type DocumentStudyStateInput = {
  storagePath: string | null;
  extractionStatus: DocumentExtractionStatus;
  summary: { id: string } | null;
  flashcardSet: { _count: { cards: number } } | null;
  quizSet: {
    _count: { questions: number };
    attempts: Array<{
      correctAnswers: number;
      totalQuestions: number;
      createdAt: Date;
    }>;
  } | null;
};

export function getDocumentStudyState(
  document: DocumentStudyStateInput,
): DocumentStudyState {
  const hasSummary = Boolean(document.summary);
  const flashcardCount = document.flashcardSet?._count.cards ?? 0;
  const quizQuestionCount = document.quizSet?._count.questions ?? 0;
  const lastAttempt = document.quizSet?.attempts[0] ?? null;

  const lastScorePercent =
    lastAttempt && lastAttempt.totalQuestions > 0
      ? Math.round((lastAttempt.correctAnswers / lastAttempt.totalQuestions) * 100)
      : null;

  const needsGeminiToRead =
    Boolean(document.storagePath) &&
    (document.extractionStatus === DocumentExtractionStatus.INSUFFICIENT ||
      document.extractionStatus === DocumentExtractionStatus.FAILED);

  const completedSteps = [
    hasSummary,
    flashcardCount > 0,
    quizQuestionCount > 0,
  ].filter(Boolean).length;

  // The next useful thing to do, in the order a study pass actually runs.
  let nextAction: string;

  if (!hasSummary) {
    nextAction = "Generate a summary";
  } else if (flashcardCount === 0) {
    nextAction = "Make flashcards";
  } else if (quizQuestionCount === 0) {
    nextAction = "Create a quiz";
  } else if (lastScorePercent === null) {
    nextAction = "Take the quiz";
  } else if (lastScorePercent < 80) {
    nextAction = "Review and retake";
  } else {
    nextAction = "Review";
  }

  return {
    hasSummary,
    flashcardCount,
    quizQuestionCount,
    lastScorePercent,
    lastQuizAt: lastAttempt?.createdAt ?? null,
    needsGeminiToRead,
    completedSteps,
    totalSteps: 3,
    nextAction,
  };
}

export async function getOwnedDocumentOrThrow(documentId: string) {
  const appUser = await requireOnboardedAppUser();
  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId: appUser.id,
    },
    select: documentDetailSelect,
  });

  if (!document) {
    notFound();
  }

  return document;
}

/** Everything the document detail route renders, in one shape. */
export type DocumentDetail = Awaited<ReturnType<typeof getOwnedDocumentOrThrow>>;

export function getDocumentExcerpt(content: string, maxLength = 180) {
  const normalized = content.replace(/\s+/g, " ").trim();

  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength).trimEnd()}...`;
}

export function getDocumentPreviewText(document: {
  content: string;
  sourceType: DocumentSourceType;
  originalFileName: string | null;
}, maxLength = 180) {
  if (document.content.trim()) {
    return getDocumentExcerpt(document.content, maxLength);
  }

  if (document.sourceType === DocumentSourceType.PDF) {
    return document.originalFileName ?? "PDF";
  }

  return "No notes added yet.";
}

export function getDocumentWordCount(content: string) {
  const normalized = content.trim();

  if (!normalized) {
    return 0;
  }

  return normalized.split(/\s+/).length;
}

export function getDocumentSourceLabel(document: {
  sourceType: DocumentSourceType;
  storagePath: string | null;
}) {
  if (document.storagePath || document.sourceType === DocumentSourceType.PDF) {
    return "PDF source";
  }

  return "Manual notes";
}

export function getDocumentIngestionLabel(status: DocumentIngestionStatus) {
  if (status === DocumentIngestionStatus.PENDING) {
    return "Stored, awaiting ingestion";
  }

  return "Ready";
}

export function getDocumentNotice(notice?: string) {
  switch (notice) {
    case "created":
      return {
        tone: "success" as const,
        message: "Document added. Generate a summary, flashcards, or a quiz whenever you're ready.",
      };
    case "uploaded":
      return {
        tone: "success" as const,
        message: "PDF added to your library. You can summarize it, turn it into flashcards, or ask questions about it.",
      };
    case "already-in-library":
      return {
        tone: "success" as const,
        message: "You already had this PDF, so we opened it instead of adding a second copy.",
      };
    case "updated":
      return {
        tone: "success" as const,
        message: "Document changes saved.",
      };
    case "summary-generated":
      return {
        tone: "success" as const,
        message: "Summary generated and saved to this document.",
      };
    case "summary-regenerated":
      return {
        tone: "success" as const,
        message: "Summary regenerated and saved.",
      };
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
    case "regenerated-all":
      return {
        tone: "success" as const,
        message: "Every saved study output for this document was regenerated.",
      };
    case "regenerated-all-partial":
      return {
        tone: "warning" as const,
        message: "Some study outputs regenerated, but not all of them. Try the ones that are still stale on their own tab.",
      };
    case "deleted":
      return {
        tone: "success" as const,
        message: "Document deleted.",
      };
    case "deleted-storage-warning":
      return {
        tone: "warning" as const,
        message: "Document deleted, but its PDF file could not be removed automatically.",
      };
    case "missing":
      return {
        tone: "warning" as const,
        message: "That document is no longer in your library.",
      };
    case "file-unavailable":
      return {
        tone: "warning" as const,
        message: "That PDF can't be opened right now. Try again in a moment.",
      };
    default:
      return undefined;
  }
}
