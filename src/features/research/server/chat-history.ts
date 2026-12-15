import "server-only";

import type { ChatReplyFlagReason } from "@prisma/client";
import { historyFindingCitations } from "@/src/features/research/domain/chat-citations";
import { readAskAgainQuestion, readResearchCard, readResearchReply } from "@/src/features/research/domain/chat-reply";
import { replyFlagNotice } from "@/src/features/research/domain/reply-flags";
import { historyTextForCard } from "@/src/features/research/server/chat-search";
import { prisma } from "@/src/lib/db/client";

export type HistoryMessage = { id: string; role: string; content: string };
type HistoryPack = { sourceIds: string[]; findingIdsBySource?: Record<string, string[]>; notSent?: readonly { id: string; cite: string }[] };

// A saved reply stores [@source#finding]; the model is shown this pack's
// [S2.3] instead, since the citation rule forbids source ids.
function assistantHistoryText(content: string, pack: HistoryPack) {
  const card = readResearchCard(content);
  return card
    ? historyTextForCard(card)
    : historyFindingCitations(
        readResearchReply(content).text,
        pack.sourceIds,
        pack.findingIdsBySource ?? {},
        Object.fromEntries((pack.notSent ?? []).map((entry) => [entry.id, entry.cite])),
      );
}

/**
 * Oldest first. A flagged reply becomes the fixed notice (the student's note
 * never goes to the model); an ask-again question loses its marker.
 */
export function historyForModel(
  messages: readonly HistoryMessage[],
  flagReasons: ReadonlyMap<string, ChatReplyFlagReason>,
  pack: HistoryPack,
) {
  return messages.map((entry) => {
    if (entry.role === "USER") {
      return { role: "USER" as const, content: readAskAgainQuestion(entry.content)?.text ?? entry.content };
    }
    const reason = flagReasons.get(entry.id);
    return {
      role: "ASSISTANT" as const,
      content: reason ? replyFlagNotice(reason) : assistantHistoryText(entry.content, pack),
    };
  });
}

/** The history the model sees for messages (oldest first), with this student's flags applied. */
export async function buildResearchHistory(userId: string, messages: readonly HistoryMessage[], pack: HistoryPack) {
  const ids = messages.filter((entry) => entry.role !== "USER").map((entry) => entry.id);
  const flags = ids.length
    ? await prisma.chatReplyFlag.findMany({ where: { userId, messageId: { in: ids } }, select: { messageId: true, reason: true } })
    : [];
  return historyForModel(messages, new Map(flags.map((flag) => [flag.messageId, flag.reason])), pack);
}
