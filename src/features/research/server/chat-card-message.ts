import "server-only";

import { ChatMessageRole } from "@prisma/client";
import {
  readResearchCard,
  storeResearchCard,
  type ResearchChatCard,
} from "@/src/features/research/domain/chat-reply";
import { projectChatScope } from "@/src/features/research/server/chats";
import { prisma } from "@/src/lib/db/client";

// A card stored in a research chat message, read and written only through the
// owner's own project chat. Ids arrive from a request, so the lookup is scoped
// to the caller's user, project and session: another user's message id, or one
// from another chat, is simply not found.

export async function readOwnedChatCard<K extends ResearchChatCard["kind"]>(
  userId: string,
  projectId: string,
  sessionId: string,
  messageId: string,
  kind: K | readonly K[],
): Promise<{ messageId: string; card: Extract<ResearchChatCard, { kind: K }> } | null> {
  if (!projectId || !sessionId || !messageId) return null;
  const message = await prisma.chatMessage.findFirst({
    where: {
      id: messageId,
      sessionId,
      role: ChatMessageRole.ASSISTANT,
      session: { ...projectChatScope(userId, projectId), id: sessionId },
    },
    select: { content: true },
  });
  const card = message ? readResearchCard(message.content) : null;
  if (!card || !(Array.isArray(kind) ? kind : [kind]).includes(card.kind as K)) return null;
  return { messageId, card: card as Extract<ResearchChatCard, { kind: K }> };
}

/** Replaces a stored card. Owner-scoped: someone else's message is left alone. */
export async function writeChatCard(userId: string, messageId: string, card: ResearchChatCard): Promise<void> {
  await prisma.chatMessage.updateMany({
    where: { id: messageId, role: ChatMessageRole.ASSISTANT, session: { userId } },
    data: { content: storeResearchCard(card) },
  });
}
