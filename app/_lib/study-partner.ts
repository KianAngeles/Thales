import { cache } from "react";
import { ChatSessionMode, ChatSessionSurface, type Prisma } from "@prisma/client";
import { notFound } from "next/navigation";
import { prisma } from "@/app/_lib/prisma";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";

// Messages created in the same turn share one createdAt (Postgres now()
// is stable per transaction), so id — a monotonically increasing cuid —
// breaks ties and keeps chronological order correct.
const mostRecentMessageFirst: Prisma.ChatMessageOrderByWithRelationInput[] = [
  { createdAt: "desc" },
  { id: "desc" },
];

const chatMessageSelect = {
  id: true,
  role: true,
  content: true,
  model: true,
  provider: true,
  degradedGrounding: true,
  attachedDocumentId: true,
  attachedDocumentTitle: true,
  createdAt: true,
} as const;

const chatSessionListSelect = {
  id: true,
  title: true,
  mode: true,
  pinned: true,
  createdAt: true,
  updatedAt: true,
  documentId: true,
  document: {
    select: {
      id: true,
      title: true,
    },
  },
  messages: {
    orderBy: mostRecentMessageFirst,
    take: 1,
    select: chatMessageSelect,
  },
} as const;

const chatSessionDetailSelect = {
  id: true,
  title: true,
  mode: true,
  createdAt: true,
  updatedAt: true,
  documentId: true,
  document: {
    select: {
      id: true,
      title: true,
      sourceType: true,
      updatedAt: true,
    },
  },
  messages: {
    orderBy: mostRecentMessageFirst,
    take: 24,
    select: chatMessageSelect,
  },
} as const;

const attachmentOptionSelect = {
  id: true,
  title: true,
  sourceType: true,
  origin: true,
  updatedAt: true,
} as const;

function reverseMessages<
  T extends {
    messages: Array<{
      id: string;
      role: string;
      content: string;
      model: string | null;
      createdAt: Date;
    }>;
  },
>(session: T): T {
  return {
    ...session,
    messages: [...session.messages].reverse(),
  };
}

export const listStudyPartnerSessionsForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();

  return prisma.chatSession.findMany({
    where: {
      userId: appUser.id,
      // Widget threads are throwaway questions with a one-day life; they
      // would only clutter the saved conversation list.
      surface: ChatSessionSurface.WORKSPACE,
    },
    orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }],
    select: chatSessionListSelect,
  });
});

export const widgetSessionLifetimeMs = 24 * 60 * 60 * 1000;

export function getWidgetSessionCutoff() {
  return new Date(Date.now() - widgetSessionLifetimeMs);
}

/**
 * Drops widget conversations older than a day. There is no scheduler in
 * this project, so expiry is enforced whenever the widget is used, and
 * reads are bounded by the same cutoff — nothing past its life can be
 * shown even if a sweep has not run yet.
 */
export async function sweepExpiredWidgetSessions(userId: string) {
  return prisma.chatSession.deleteMany({
    where: {
      userId,
      surface: ChatSessionSurface.WIDGET,
      updatedAt: { lt: getWidgetSessionCutoff() },
    },
  });
}

/**
 * The live widget thread for a page: one per document, plus one for
 * everywhere else. Returns null when there is nothing recent to resume.
 */
export async function getWidgetSessionForContext(input: {
  userId: string;
  documentId: string | null;
}) {
  const session = await prisma.chatSession.findFirst({
    where: {
      userId: input.userId,
      surface: ChatSessionSurface.WIDGET,
      documentId: input.documentId,
      updatedAt: { gte: getWidgetSessionCutoff() },
    },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      documentId: true,
      messages: {
        orderBy: mostRecentMessageFirst,
        take: 30,
        select: chatMessageSelect,
      },
    },
  });

  return session ? reverseMessages(session) : null;
}

export const listStudyPartnerSessionSnapshotsForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();
  const sessions = await prisma.chatSession.findMany({
    where: {
      userId: appUser.id,
    },
    orderBy: {
      updatedAt: "desc",
    },
    select: chatSessionDetailSelect,
  });

  return sessions.map((session) => reverseMessages(session));
});

export const listDocumentAttachmentOptionsForCurrentUser = cache(async () => {
  const appUser = await requireOnboardedAppUser();

  return prisma.document.findMany({
    where: {
      userId: appUser.id,
    },
    orderBy: {
      updatedAt: "desc",
    },
    select: attachmentOptionSelect,
  });
});

export async function getOwnedStudyPartnerSessionOrThrow(sessionId: string) {
  const appUser = await requireOnboardedAppUser();
  const session = await prisma.chatSession.findFirst({
    where: {
      id: sessionId,
      userId: appUser.id,
    },
    select: chatSessionDetailSelect,
  });

  if (!session) {
    notFound();
  }

  return reverseMessages(session);
}

export async function getLatestDocumentChatSessionForCurrentUser(
  documentId: string,
) {
  const appUser = await requireOnboardedAppUser();
  const session = await prisma.chatSession.findFirst({
    where: {
      userId: appUser.id,
      documentId,
      mode: ChatSessionMode.DOCUMENT,
    },
    orderBy: {
      updatedAt: "desc",
    },
    select: {
      ...chatSessionDetailSelect,
      messages: {
        orderBy: mostRecentMessageFirst,
        take: 8,
        select: chatMessageSelect,
      },
    },
  });

  return session ? reverseMessages(session) : null;
}

export type StudyPartnerSessionSummary = Awaited<
  ReturnType<typeof listStudyPartnerSessionsForCurrentUser>
>[number];

export type StudyPartnerSessionSnapshot = Awaited<
  ReturnType<typeof listStudyPartnerSessionSnapshotsForCurrentUser>
>[number];

export type StudyPartnerAttachmentOption = Awaited<
  ReturnType<typeof listDocumentAttachmentOptionsForCurrentUser>
>[number];
