import { cache } from "react";
import {
  DocumentIngestionStatus,
  DocumentSourceType,
} from "@prisma/client";
import { notFound } from "next/navigation";
import { prisma } from "@/app/_lib/prisma";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";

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
} as const;

const summarySelect = {
  id: true,
  content: true,
  model: true,
  generationCount: true,
  createdAt: true,
  updatedAt: true,
} as const;

const flashcardSelect = {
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
} as const;

const quizSetSelect = {
  id: true,
  title: true,
  model: true,
  generationCount: true,
  createdAt: true,
  updatedAt: true,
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
    take: 1,
    select: quizAttemptSummarySelect,
  },
} as const;

const documentDetailSelect = {
  ...documentListSelect,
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

export const listDocumentsForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();

  return prisma.document.findMany({
    where: {
      userId: appUser.id,
    },
    orderBy: {
      updatedAt: "desc",
    },
    select: documentListSelect,
  });
});

export const getDocumentCountForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();

  return prisma.document.count({
    where: {
      userId: appUser.id,
    },
  });
});

export const getSummaryCountForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();

  return prisma.summary.count({
    where: {
      document: {
        userId: appUser.id,
      },
    },
  });
});

export const getRecentDocumentsForCurrentUser = cache(async (limit = 3) => {
  const appUser = await requireOnboardedAppUser();

  return prisma.document.findMany({
    where: {
      userId: appUser.id,
    },
    orderBy: {
      updatedAt: "desc",
    },
    take: limit,
    select: documentListSelect,
  });
});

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
    return document.originalFileName
      ? `Attached PDF: ${document.originalFileName}. Summary generation can use the stored file directly.`
      : "Attached PDF uploaded. Summary generation can use the stored file directly.";
  }

  return "No source content added yet.";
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
        message: "Document created. Refine the source here before generating summaries, flashcards, or quizzes.",
      };
    case "uploaded":
      return {
        tone: "success" as const,
        message: "PDF uploaded and attached to the document record. The file is stored and ready for the document-centered study pipeline.",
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
    case "deleted":
      return {
        tone: "success" as const,
        message: "Document deleted.",
      };
    case "deleted-storage-warning":
      return {
        tone: "warning" as const,
        message: "Document deleted, but the attached PDF could not be removed from storage automatically.",
      };
    case "missing":
      return {
        tone: "warning" as const,
        message: "That document is no longer available in your workspace.",
      };
    case "file-unavailable":
      return {
        tone: "warning" as const,
        message: "The attached PDF is unavailable right now. Check that the storage bucket and file still exist.",
      };
    default:
      return undefined;
  }
}
