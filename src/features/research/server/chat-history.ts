import "server-only";

import type { ChatReplyFlagReason } from "@prisma/client";
import { historyFindingCitations, stableSourceCitations } from "@/src/features/research/domain/chat-citations";
import { readAskAgainQuestion, readResearchCard, readResearchReply } from "@/src/features/research/domain/chat-reply";
import { replyFlagNotice } from "@/src/features/research/domain/reply-flags";
import { historyTextForCard } from "@/src/features/research/server/chat-search";
import { trimHistory } from "@/src/features/research/domain/trim-history";
import { prisma } from "@/src/lib/db/client";

/** How many earlier messages a research turn sends the model. */
export const HISTORY_WINDOW = 12;

/** `researchSourceIds`: the papers a reply was given, which its stored [S2] counts in. */
export type HistoryMessage = { id: string; role: string; content: string; researchSourceIds?: readonly string[] | null };
export type HistoryPack = { sourceIds: string[]; findingIdsBySource?: Record<string, string[]>; notSent?: readonly { id: string; cite: string }[] };

// A saved reply stores [@source#finding], and [S2] counted in the papers it
// was given; the model is shown this pack's [S2.3] instead, since the
// citation rule forbids source ids.
function assistantHistoryText(entry: HistoryMessage, pack: HistoryPack) {
  const { content } = entry;
  const card = readResearchCard(content);
  return card
    ? historyTextForCard(card)
    : historyFindingCitations(
        stableSourceCitations(readResearchReply(content).text, entry.researchSourceIds ?? []),
        pack.sourceIds,
        pack.findingIdsBySource ?? {},
        Object.fromEntries((pack.notSent ?? []).map((sent) => [sent.id, sent.cite])),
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
      content: reason ? replyFlagNotice(reason) : assistantHistoryText(entry, pack),
    };
  });
}

export type ResearchHistory = { role: "USER" | "ASSISTANT"; content: string }[];

/** The history for messages and flags already read, trimmed, per pack. */
export function researchHistoryFrom(
  messages: readonly HistoryMessage[],
  flags: readonly { messageId: string; reason: ChatReplyFlagReason }[],
): (pack: HistoryPack) => ResearchHistory {
  const reasons = new Map(flags.map((flag) => [flag.messageId, flag.reason]));
  return (pack) => trimHistory(historyForModel(messages, reasons, pack));
}

/**
 * The history the model sees for messages (oldest first), with this student's
 * flags applied, then trimmed. The messages route and both ask-again modes
 * build it here, so they trim alike. Returned per pack, because its citations
 * are numbered by the papers sent beside it, and a turn may be sent with fewer.
 */
export async function buildResearchHistory(
  userId: string, messages: readonly HistoryMessage[],
): Promise<(pack: HistoryPack) => ResearchHistory> {
  const ids = messages.filter((entry) => entry.role !== "USER").map((entry) => entry.id);
  const flags = ids.length
    ? await prisma.chatReplyFlag.findMany({ where: { userId, messageId: { in: ids } }, select: { messageId: true, reason: true } })
    : [];
  return researchHistoryFrom(messages, flags);
}
