import "server-only";

import { ChatMessageRole, type ChatReplyFlagReason } from "@prisma/client";
import { findRealQuestion } from "@/src/features/research/domain/chat-reply";
import { REPLY_FLAG_LABELS } from "@/src/features/research/domain/reply-flags";
import { buildResearchHistory } from "@/src/features/research/server/chat-history";
import { projectChatScope } from "@/src/features/research/server/chats";
import type { ResearchChatContext } from "@/src/features/research/server/research-chat";
import { estimateChatTurn } from "@/src/features/usage/domain/estimates";
import { prisma } from "@/src/lib/db/client";

export const ASK_AGAIN_INTENT = "ask-again";
/** How many earlier messages a research turn sends the model. */
export const HISTORY_WINDOW = 12;

type AskAgainPack = Pick<ResearchChatContext, "sourceIds"> & Partial<Pick<ResearchChatContext, "findingIdsBySource">>;

export type AskAgainTurn = {
  question: string;
  reason: ChatReplyFlagReason;
  history: { role: "USER" | "ASSISTANT"; content: string }[];
  instruction: string;
};

function askAgainInstruction(reason: ChatReplyFlagReason, note: string | null) {
  return `The student flagged the previous answer to this question as: ${REPLY_FLAG_LABELS[reason]}.${note ? ` Their note: "${note}"` : ""} Answer again using only what the source notes say, and cite every claim.`;
}

/**
 * What re-asking a flagged reply sends. Owner-scoped; null unless the message
 * is a reply in this chat that this student flagged and a real question stands
 * behind it. The history is the window before that question, built by the same
 * rules as any turn (the student's note never reaches it).
 */
export async function buildAskAgainTurn(
  userId: string,
  projectId: string,
  sessionId: string,
  messageId: string,
  pack: AskAgainPack,
): Promise<AskAgainTurn | null> {
  const session = await prisma.chatSession.findFirst({
    where: { ...projectChatScope(userId, projectId), id: sessionId },
    select: {
      messages: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, role: true, content: true } },
    },
  });
  const reply = session?.messages.find((message) => message.id === messageId);
  if (!session || !reply || reply.role !== ChatMessageRole.ASSISTANT) return null;

  const flag = await prisma.chatReplyFlag.findFirst({
    where: { messageId, userId },
    select: { reason: true, note: true },
  });
  if (!flag) return null;

  const question = findRealQuestion(session.messages, messageId);
  if (!question) return null;
  const at = session.messages.findIndex((message) => message.id === question.id);
  const before = session.messages.slice(Math.max(0, at - HISTORY_WINDOW), at);

  return {
    question: question.content,
    reason: flag.reason,
    history: await buildResearchHistory(userId, before, pack),
    instruction: askAgainInstruction(flag.reason, flag.note),
  };
}

/**
 * The one place a re-ask is composed and priced, so the quote the student
 * confirms and the hold the messages route takes cannot drift apart.
 */
export async function prepareAskAgain(
  input: { userId: string; projectId: string; sessionId: string; messageId: string },
  context: ResearchChatContext,
) {
  const turn = await buildAskAgainTurn(input.userId, input.projectId, input.sessionId, input.messageId, context);
  if (!turn) return null;
  const message = `${turn.question}\n\n${turn.instruction}`;
  const estimate = estimateChatTurn({ message, history: turn.history, document: context.document });
  return { turn, message, estimate };
}
