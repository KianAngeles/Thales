import "server-only";

import { ChatMessageRole, ChatSessionMode } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { qualifiesForSynthesis } from "@/src/features/research/domain/matrix";
import { listSources } from "@/src/features/research/server/sources";

export async function readLandingProjects(userId: string, projectIds: string[]) {
  if (!projectIds.length) return [];
  const [sources, sections] = await Promise.all([
    Promise.all(projectIds.map((id) => listSources(userId, id))),
    prisma.researchSection.findMany({
      where: { userId, projectId: { in: projectIds } },
      orderBy: [{ projectId: "asc" }, { order: "asc" }],
      select: { id: true, title: true, projectId: true },
    }),
  ]);
  const sectionsByProject = new Map<string, Array<{ id: string; title: string }>>();
  for (const { id, title, projectId } of sections) {
    const entries = sectionsByProject.get(projectId) ?? [];
    entries.push({ id, title });
    sectionsByProject.set(projectId, entries);
  }

  return projectIds.map((id, index) => ({
    id,
    sourceCount: sources[index].length,
    groundedCount: sources[index].filter(qualifiesForSynthesis).length,
    sections: sectionsByProject.get(id) ?? [],
  }));
}

export async function listRecentResearchChats(userId: string) {
  return prisma.chatSession.findMany({
    where: { userId, mode: ChatSessionMode.RESEARCH, researchProject: { archivedAt: null } },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 3,
    select: {
      id: true,
      title: true,
      researchProjectId: true,
      updatedAt: true,
      messages: {
        where: { role: ChatMessageRole.USER },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 1,
        select: { content: true },
      },
    },
  });
}

export async function readLandingChat(userId: string, projectId: string, chatId: string) {
  const chat = await prisma.chatSession.findFirst({
    where: { id: chatId, userId, researchProjectId: projectId, mode: ChatSessionMode.RESEARCH },
    select: {
      id: true,
      messages: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 30,
        select: { role: true, content: true, provider: true, model: true },
      },
    },
  });
  if (!chat) return null;
  return {
    id: chat.id,
    turns: chat.messages.reverse().map((message) => ({
      role: message.role === ChatMessageRole.USER ? "user" as const : "assistant" as const,
      text: message.content,
      provider: message.provider ?? undefined,
      model: message.model ?? undefined,
    })),
  };
}
