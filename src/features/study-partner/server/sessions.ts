import "server-only";

import { cache } from "react";
import { ChatMessageRole, ChatSessionMode, ChatSessionSurface, type Prisma } from "@prisma/client";
import {
  getDocumentStudyState,
  type DocumentStudyStateInput,
} from "@/src/features/documents/server/documents";
import { prisma } from "@/src/lib/db/client";
import { buildQuizHref, type QuizChatAction } from "@/src/features/study-partner/domain/quiz-chat-action";
import type { ClosedQuizOffer, QuizOffer } from "@/src/features/study-partner/domain/quiz-offer";
import { readChatDocumentSizes } from "@/src/features/study-partner/server/message-price";
import type { ChatDocumentSize } from "@/src/features/usage/domain/chat-message-price";
import { readThreadQuizOffers } from "@/src/features/study-partner/server/quiz-offer";
import {
  getOptionalOnboardedAppUser,
  requireOnboardedAppUser,
} from "@/src/server/auth/session";

// Messages created in the same turn share one createdAt (Postgres now()
// is stable per transaction), so id breaks ties and keeps chronological order
// correct: a rising cuid, or one that ends in -1 for the message and -2 for
// its reply.
export const mostRecentMessageFirst: Prisma.ChatMessageOrderByWithRelationInput[] = [
  { createdAt: "desc" },
  { id: "desc" },
];

/**
 * The quiz a reply created, read live rather than snapshotted onto the
 * message: a regenerated quiz would otherwise be described by a stale
 * question count, and a deleted one by a card that leads nowhere. Null
 * simply stops the action rendering, leaving the reply's text intact.
 */
export const chatMessageQuizSelect = {
  id: true,
  title: true,
  document: {
    select: {
      title: true,
    },
  },
  collection: {
    select: {
      name: true,
    },
  },
  _count: {
    select: {
      questions: true,
    },
  },
} as const;

const chatMessagePreviewSelect = {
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

const chatMessageSelect = {
  ...chatMessagePreviewSelect,
  quizSet: {
    select: chatMessageQuizSelect,
  },
} as const;

type ChatMessageQuizRecord = {
  id: string;
  title: string;
  document: { title: string } | null;
  collection: { name: string } | null;
  _count: { questions: number };
};

/** The saved quiz as the thread's "Start quiz" action, or null if it is gone. */
export function toQuizChatAction(
  quizSet: ChatMessageQuizRecord | null,
): QuizChatAction | null {
  if (!quizSet) {
    return null;
  }

  return {
    quizSetId: quizSet.id,
    title: quizSet.title,
    questionCount: quizSet._count.questions,
    sourceLabel: quizSet.document?.title ?? quizSet.collection?.name ?? null,
    sourceKind: quizSet.document ? "document" : quizSet.collection ? "collection" : null,
    href: buildQuizHref(quizSet.id),
  };
}

function withQuizAction<
  T extends { quizSet: ChatMessageQuizRecord | null },
>(message: T) {
  const { quizSet, ...rest } = message;

  return {
    ...rest,
    quiz: toQuizChatAction(quizSet),
  };
}

const chatSessionListSelect = {
  id: true,
  title: true,
  mode: true,
  pinned: true,
  researchProject: { select: { id: true, title: true } },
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
    // The sidebar shows a one-line preview and never renders an action, so
    // it does not pay for the quiz join.
    select: chatMessagePreviewSelect,
  },
} as const;

/**
 * What has already been made from a document. The chat header states this
 * back to the student ("Thales is studying this with you, and here is what
 * exists"), so it is read from the same relations the rest of the app
 * counts from — never estimated, and omitted entirely when absent.
 */
const documentStudyStateSelect = {
  storagePath: true,
  extractionStatus: true,
  summary: { select: { id: true } },
  flashcardSet: { select: { _count: { select: { cards: true } } } },
  quizSet: {
    select: {
      _count: { select: { questions: true } },
      attempts: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { correctAnswers: true, totalQuestions: true, createdAt: true },
      },
    },
  },
} as const;

const documentContextSelect = {
  id: true,
  title: true,
  sourceType: true,
  updatedAt: true,
  ...documentStudyStateSelect,
} as const;

/** The serializable slice of the study state the chat UI actually renders. */
export type DocumentContextResources = {
  hasSummary: boolean;
  flashcardCount: number;
  quizQuestionCount: number;
  lastScorePercent: number | null;
  /** Scanned or image-only: only Gemini can read this file's contents. */
  needsGeminiToRead: boolean;
};

function toDocumentContextResources(
  document: DocumentStudyStateInput,
): DocumentContextResources {
  const state = getDocumentStudyState(document);

  return {
    hasSummary: state.hasSummary,
    flashcardCount: state.flashcardCount,
    quizQuestionCount: state.quizQuestionCount,
    lastScorePercent: state.lastScorePercent,
    needsGeminiToRead: state.needsGeminiToRead,
  };
}

// Each thread loads one message more than it shows: an offer that is the first
// one shown is only recognised by the student's message before it.
const SESSION_MESSAGES_SHOWN = 24;
const WIDGET_MESSAGES_SHOWN = 30;

const chatSessionDetailSelect = {
  id: true,
  title: true,
  mode: true,
  researchProjectId: true,
  createdAt: true,
  updatedAt: true,
  documentId: true,
  document: {
    select: documentContextSelect,
  },
  messages: {
    orderBy: mostRecentMessageFirst,
    take: SESSION_MESSAGES_SHOWN + 1,
    select: chatMessageSelect,
  },
} as const;

const ATTACHMENT_OPTIONS_LISTED = 100;

const attachmentOptionSelect = {
  id: true,
  title: true,
  sourceType: true,
  origin: true,
  updatedAt: true,
  ...documentStudyStateSelect,
} as const;

/**
 * Oldest first, with each reply's saved quiz turned into the action the
 * thread renders. The relation rows stop here on purpose: a client
 * component should receive the action, not the QuizSet record.
 */
function toThreadMessages<T extends { quizSet: ChatMessageQuizRecord | null }>(
  messages: T[],
) {
  return [...messages].reverse().map(withQuizAction);
}

/** The same, with the quiz offers still open in it, at today's price. */
async function toThreadWithOffers<
  T extends Parameters<typeof readThreadQuizOffers>[1][number] & {
    quizSet: ChatMessageQuizRecord | null;
  },
>(userId: string, messages: T[], shown: number) {
  // Without the offers their buttons are missing; the messages still show.
  const offers = await readThreadQuizOffers(userId, [...messages].reverse()).catch((error: unknown) => {
    console.error("[study-partner.chat] could not look up the quiz offers:", error);
    return new Map<string, QuizOffer | ClosedQuizOffer>();
  });

  return toThreadMessages(messages)
    .slice(-shown)
    .map((message) => ({ ...message, quizOffer: offers.get(message.id) ?? null }));
}

const REPLY_SEARCH_CHARS = 8_000;

/**
 * What the sidebar's search gets of a chat's last message, sent with every page.
 * A student's own message is whole: it is 24 KB at most. A reply is cut, since a
 * saved list of papers can be very long, so a word late in a long reply isn't
 * found. Never cut inside a character.
 */
function searchableText({ role, content }: { role: ChatMessageRole; content: string }) {
  return role === ChatMessageRole.USER ? content : content.slice(0, REPLY_SEARCH_CHARS).replace(/[\uD800-\uDBFF]$/, "");
}

export const listStudyPartnerSessionsForCurrentUser = cache(async () => {
  // Signed-out visitors browse this surface read-only, so it returns
  // empty rather than redirecting.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return [];
  }

  const sessions = await prisma.chatSession.findMany({
    where: {
      userId: appUser.id,
      // Widget threads are throwaway questions with a one-day life; they
      // would only clutter the saved conversation list.
      surface: ChatSessionSurface.WORKSPACE,
      OR: [{ mode: { not: ChatSessionMode.RESEARCH } }, { researchProject: { userId: appUser.id } }],
    },
    orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }, { id: "desc" }],
    take: 50,
    select: chatSessionListSelect,
  });

  return sessions.map((session) => ({
    ...session,
    messages: session.messages.map((message) => ({ ...message, content: searchableText(message) })),
  }));
});

export const widgetSessionLifetimeMs = 24 * 60 * 60 * 1000;

export function getWidgetSessionCutoff() {
  return new Date(Date.now() - widgetSessionLifetimeMs);
}

/** No page shows a widget chat past its day, though the student's own data download still has it until it is deleted. */
export function notExpiredWidgetSession() {
  return {
    OR: [
      { surface: { not: ChatSessionSurface.WIDGET } },
      { updatedAt: { gte: getWidgetSessionCutoff() } },
    ],
  } satisfies Prisma.ChatSessionWhereInput;
}

/**
 * Marks a widget chat as recent when a message arrives, because the turn is
 * only saved once its reply is written and the sweep could delete the chat
 * before that. False when the chat is already gone. Other chats never expire.
 */
export async function keepWidgetSession(session: { id: string; surface: ChatSessionSurface }) {
  if (session.surface !== ChatSessionSurface.WIDGET) {
    return true;
  }

  const { count } = await prisma.chatSession.updateMany({
    where: { id: session.id },
    data: { updatedAt: new Date() },
  });

  return count > 0;
}

/**
 * Deletes every student's widget chats past 24 hours, with their messages. The
 * privacy page promises this each time anyone opens the small window, so it has
 * no pause and no limit. One statement: the database checks the date again on
 * each row as it deletes it, so a chat that just got a message is kept, and two
 * openings at once are harmless. A failure is logged and the window still opens.
 */
export async function sweepExpiredWidgetSessions() {
  try {
    await prisma.chatSession.deleteMany({
      where: {
        surface: ChatSessionSurface.WIDGET,
        updatedAt: { lt: getWidgetSessionCutoff() },
      },
    });
  } catch (error) {
    console.error("Widget session retention sweep failed", error);
  }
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
        take: WIDGET_MESSAGES_SHOWN + 1,
        select: chatMessageSelect,
      },
    },
  });

  return session
    ? {
        ...session,
        messages: await toThreadWithOffers(
          input.userId,
          session.messages,
          WIDGET_MESSAGES_SHOWN,
        ),
      }
    : null;
}

export const listStudyPartnerSessionSnapshotsForCurrentUser = cache(async (
  requestedSessionId?: string,
) => {
  // Signed-out visitors browse this surface read-only, so it returns
  // empty rather than redirecting.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser || !requestedSessionId) {
    return [];
  }
  const sessions = await prisma.chatSession.findMany({
    where: {
      userId: appUser.id,
      id: requestedSessionId,
      ...notExpiredWidgetSession(),
    },
    take: 1,
    select: chatSessionDetailSelect,
  });

  // The relation rows the study state was counted from are dropped here:
  // a client component should receive the counts, not the records.
  return Promise.all(sessions.map(async (session) => ({
    ...session,
    messages: await toThreadWithOffers(
      appUser.id,
      // A project chat is only looked up here to be sent to its own page, and
      // never holds an offer.
      session.mode === ChatSessionMode.RESEARCH ? [] : session.messages,
      SESSION_MESSAGES_SHOWN,
    ),
    document: session.document
      ? {
          id: session.document.id,
          title: session.document.title,
          sourceType: session.document.sourceType,
          updatedAt: session.document.updatedAt,
          resources: toDocumentContextResources(session.document),
        }
      : null,
  })));
});

export const listDocumentAttachmentOptionsForCurrentUser = cache(async () => {
  // Signed-out visitors browse this surface read-only, so it returns
  // empty rather than redirecting.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return [];
  }
  const [documents, chatSizes] = await Promise.all([
    prisma.document.findMany({
      where: {
        userId: appUser.id,
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: ATTACHMENT_OPTIONS_LISTED,
      select: attachmentOptionSelect,
    }),
    // Without the sizes the line under the box says nothing; the list still works.
    readChatDocumentSizes(appUser.id, { take: ATTACHMENT_OPTIONS_LISTED }).catch((error: unknown) => {
      console.error("[study-partner.chat] could not price a message:", error);
      return new Map<string, ChatDocumentSize>();
    }),
  ]);

  return documents.map((document) => ({
    id: document.id,
    title: document.title,
    sourceType: document.sourceType,
    origin: document.origin,
    updatedAt: document.updatedAt,
    resources: toDocumentContextResources(document),
    /** What attaching it adds to a message, for the line under the box. */
    chatSize: chatSizes.get(document.id),
  }));
});

/** The document page links to this chat but doesn't show it, so no offers here. */
export async function getLatestDocumentChatSessionForCurrentUser(
  documentId: string,
) {
  const appUser = await requireOnboardedAppUser();
  const session = await prisma.chatSession.findFirst({
    where: {
      userId: appUser.id,
      documentId,
      mode: ChatSessionMode.DOCUMENT,
      ...notExpiredWidgetSession(),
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

  return session
    ? { ...session, messages: toThreadMessages(session.messages) }
    : null;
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
