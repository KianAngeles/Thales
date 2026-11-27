import "server-only";

import { ChatMessageRole, ChatSessionMode, ChatSessionSurface } from "@prisma/client";
import { readResearchReply } from "@/src/features/research/domain/chat-reply";
import type { ProjectResearchChat, ResearchChatThread } from "@/src/features/research/domain/chats";
import { prisma } from "@/src/lib/db/client";

const recentFirst = [{ updatedAt: "desc" }, { id: "desc" }] as const;
const researchWorkspace = {
  mode: ChatSessionMode.RESEARCH,
  surface: ChatSessionSurface.WORKSPACE,
} as const;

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

export async function readProjectResearchChat(userId: string, projectId: string, sessionId: string): Promise<ResearchChatThread | null> {
  const chat = await prisma.chatSession.findFirst({
    where: { ...projectChatScope(userId, projectId), id: sessionId },
    select: {
      id: true,
      title: true,
      messages: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { role: true, content: true, provider: true, model: true, researchSourceIds: true },
      },
    },
  });
  if (!chat) return null;
  return {
    id: chat.id,
    title: chat.title,
    turns: chat.messages.map((message) => ({
      role: message.role === ChatMessageRole.USER ? "user" : "assistant",
      ...(message.role === ChatMessageRole.USER ? { text: message.content } : readResearchReply(message.content)),
      provider: message.provider ?? undefined,
      model: message.model ?? undefined,
      sourceIds: message.researchSourceIds?.length ? message.researchSourceIds : undefined,
    })),
  };
}
