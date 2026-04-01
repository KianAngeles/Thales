import { cache } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/app/_lib/prisma";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";

const documentListSelect = {
  id: true,
  title: true,
  content: true,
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

export function getDocumentWordCount(content: string) {
  const normalized = content.trim();

  if (!normalized) {
    return 0;
  }

  return normalized.split(/\s+/).length;
}

export function getDocumentNotice(notice?: string) {
  switch (notice) {
    case "created":
      return {
        tone: "success" as const,
        message: "Document created. You can refine the content here before AI features are added later.",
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
    case "missing":
      return {
        tone: "warning" as const,
        message: "That document is no longer available in your workspace.",
      };
    default:
      return undefined;
  }
}
