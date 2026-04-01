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
    select: documentListSelect,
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
      ? `Attached PDF: ${document.originalFileName}. Text extraction is prepared next.`
      : "Attached PDF uploaded. Text extraction is prepared next.";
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
        message: "Document created. You can refine the content here before AI features are added later.",
      };
    case "uploaded":
      return {
        tone: "success" as const,
        message: "PDF uploaded and attached to the document record. The file is stored and ready for the next ingestion step.",
      };
    case "updated":
      return {
        tone: "success" as const,
        message: "Document changes saved.",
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
