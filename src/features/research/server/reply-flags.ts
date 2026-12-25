import "server-only";

import { ChatMessageRole, type ChatReplyFlagReason } from "@prisma/client";
import { segmentResearchChatCitations } from "@/src/features/research/domain/chat-citations";
import {
  findRealQuestion,
  readResearchCard,
  readResearchReply,
} from "@/src/features/research/domain/chat-reply";
import {
  MAX_FLAG_NOTE,
  MAX_FLAG_QUESTION,
  MAX_FLAG_REPLY,
} from "@/src/features/research/domain/reply-flags";
import { ownedResearchChatScope } from "@/src/features/research/server/chats";
import { prisma } from "@/src/lib/db/client";

export { findRealQuestion };

export type FlagReplyResult = { ok: true } | { ok: false; message: string };

const NOT_FOUND = { ok: false, message: "That reply could not be flagged." } as const;

export async function flagReply(
  userId: string,
  input: { messageId: string; reason: ChatReplyFlagReason; note?: string },
): Promise<FlagReplyResult> {
  const note = input.note?.trim() || null;
  if (note && note.length > MAX_FLAG_NOTE) {
    return { ok: false, message: `Keep the note under ${MAX_FLAG_NOTE} characters.` };
  }

  const message = await prisma.chatMessage.findFirst({
    where: { id: input.messageId, role: ChatMessageRole.ASSISTANT, session: ownedResearchChatScope(userId) },
    select: { id: true, sessionId: true, content: true, provider: true, model: true, researchSourceIds: true },
  });
  // A reply no model wrote (the fixed handoff and text-only replies carry no
  // provider) or a card is not something a student can call wrong.
  if (!message || !message.provider || readResearchCard(message.content)) return NOT_FOUND;

  const thread = await prisma.chatMessage.findMany({
    where: { sessionId: message.sessionId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, role: true, content: true },
  });
  const question = findRealQuestion(thread, message.id)?.content ?? "";
  const { text } = readResearchReply(message.content);
  const cited = new Set<string>();
  for (const part of segmentResearchChatCitations(text, message.researchSourceIds)) {
    if (part.kind === "citation" && part.sourceId) cited.add(part.sourceId);
  }

  const snapshot = {
    reason: input.reason,
    note,
    question: question.slice(0, MAX_FLAG_QUESTION),
    replyText: text.slice(0, MAX_FLAG_REPLY),
    sourceIds: [...cited],
    provider: message.provider,
    model: message.model,
  };
  await prisma.chatReplyFlag.upsert({
    where: { messageId: message.id },
    create: { messageId: message.id, userId, ...snapshot },
    update: snapshot,
  });
  return { ok: true };
}

/** True when the student's own flag was removed. */
export async function unflagReply(userId: string, messageId: string): Promise<boolean> {
  const { count } = await prisma.chatReplyFlag.deleteMany({ where: { messageId, userId } });
  return count > 0;
}
