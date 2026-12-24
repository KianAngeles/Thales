import "server-only";

import { ChatMessageRole, ChatSessionMode, ChatSessionSurface } from "@prisma/client";
import { findRealQuestion, readAskAgainQuestion, readResearchReply } from "@/src/features/research/domain/chat-reply";
import type { ProjectResearchChat, ResearchChatThread } from "@/src/features/research/domain/chats";
import { HISTORY_WINDOW, historyForModel, type HistoryPack, type ResearchHistory } from "@/src/features/research/server/chat-history";
import { trimHistory } from "@/src/features/research/domain/trim-history";
import { annotateResearchCards } from "@/src/features/research/server/chat-search";
import { annotateSectionCards } from "@/src/features/research/server/chat-section-card";
import { prisma } from "@/src/lib/db/client";

const recentFirst = [{ updatedAt: "desc" }, { id: "desc" }] as const;
const researchWorkspace = {
  mode: ChatSessionMode.RESEARCH,
  surface: ChatSessionSurface.WORKSPACE,
} as const;

/** Every research workspace chat the student owns, in any project. */
export function ownedResearchChatScope(userId: string) {
  return { ...researchWorkspace, userId, researchProject: { userId } };
}

export function projectChatScope(userId: string, projectId: string) {
  return { ...researchWorkspace, userId, researchProjectId: projectId, researchProject: { userId } };
}

export async function listProjectResearchChats(userId: string, projectId: string): Promise<ProjectResearchChat[]> {
  const chats = await prisma.chatSession.findMany({
    where: projectChatScope(userId, projectId),
    orderBy: [...recentFirst],
    select: { id: true, title: true, updatedAt: true, _count: { select: { messages: true } } },
  });
  return chats.map(({ _count, ...chat }) => ({ ...chat, messageCount: _count.messages }));
}

export async function listRecentResearchChats(userId: string) {
  return prisma.chatSession.findMany({
    where: { ...researchWorkspace, userId, researchProject: { userId, archivedAt: null } },
    orderBy: [...recentFirst],
    take: 3,
    select: { id: true, title: true, updatedAt: true, researchProject: { select: { id: true, title: true } } },
  });
}

/** The thread, and what the next question would carry of it, read with it. */
export type ProjectChatThread = ResearchChatThread & {
  recent: { messageCount: number; historyFor: (pack: HistoryPack) => ResearchHistory };
};

export async function readProjectResearchChat(userId: string, projectId: string, sessionId: string): Promise<ProjectChatThread | null> {
  const chat = await prisma.chatSession.findFirst({
    where: { ...projectChatScope(userId, projectId), id: sessionId },
    select: {
      id: true,
      title: true,
      messages: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, role: true, content: true, provider: true, model: true, researchSourceIds: true },
      },
    },
  });
  if (!chat) return null;
  const replies = chat.messages.map((message) =>
    message.role === ChatMessageRole.USER ? null : readResearchReply(message.content));
  // One load of matches for the whole chat, not one per card.
  const stored = replies.map((reply) => (reply && "card" in reply ? reply.card : undefined));
  const [cards, sectionCards, flags] = await Promise.all([
    annotateResearchCards(userId, projectId, stored),
    annotateSectionCards(userId, projectId, stored.map((card) => (card?.kind === "section" ? card : undefined))),
    // One query for the whole chat's flags.
    prisma.chatReplyFlag.findMany({
      where: { userId, message: { sessionId: chat.id } },
      select: { messageId: true, reason: true, note: true },
    }),
  ]);
  const flagByMessage = new Map(flags.map((flag) => [flag.messageId, { reason: flag.reason, note: flag.note }]));
  const recent = chat.messages.slice(-HISTORY_WINDOW);
  const reasons = new Map(flags.map((flag) => [flag.messageId, flag.reason]));
  return {
    id: chat.id,
    title: chat.title,
    // The rules of `buildResearchHistory`, on the messages and flags above.
    recent: { messageCount: recent.length, historyFor: (pack) => trimHistory(historyForModel(recent, reasons, pack)) },
    turns: chat.messages.map((message, index) => {
      const reply = replies[index];
      const card = sectionCards[index] ?? cards[index];
      const flag = flagByMessage.get(message.id);
      const askedAgain = message.role === ChatMessageRole.USER ? readAskAgainQuestion(message.content) : null;
      // A model reply stores the papers it was given; cards and fixed replies store none.
      const givenCount = reply && !("card" in reply) ? message.researchSourceIds?.length : undefined;
      return {
        role: message.role === ChatMessageRole.USER ? "user" : "assistant",
        ...(reply
          ? {
            ...reply,
            ...(card ? { card } : {}),
            messageId: message.id,
            ...(flag ? { flag } : {}),
            canAskAgain: findRealQuestion(chat.messages, message.id) !== null,
            ...(givenCount ? { givenCount } : {}),
          }
          : { text: askedAgain?.text ?? message.content, ...(askedAgain ? { askedAgain: true } : {}) }),
        provider: message.provider ?? undefined,
        model: message.model ?? undefined,
        sourceIds: message.researchSourceIds?.length ? message.researchSourceIds : undefined,
      };
    }),
  };
}
