import type { ChatReplyFlagReason } from "@prisma/client";
import type { NoSourcesCard, PapersCard } from "./chat-reply";
import type { ChatTurnSectionCard } from "./chat-section-card";

/** A card in a turn: as stored, and a section card with its live view. */
export type ResearchChatTurnCard = PapersCard | NoSourcesCard | ChatTurnSectionCard;

export type ResearchChatTurn = {
  role: "user" | "assistant";
  text: string;
  provider?: string;
  model?: string;
  sourceIds?: string[];
  /** How many papers a model reply was given: its stored source ids. Not set on cards or fixed replies. */
  givenCount?: number;
  /**
   * Each source's finding ids by the number the pack gave the model; set on a
   * streaming turn, whose text still has [S2.3]. Saved turns store stable
   * [@source#finding] references and need none.
   */
  findingIdsBySource?: Record<string, string[]>;
  interrupted?: boolean;
  card?: ResearchChatTurnCard;
  /** Id of the stored assistant message; set on every assistant turn read from storage. */
  messageId?: string;
  /** The student's flag on this reply, if any. */
  flag?: { reason: ChatReplyFlagReason; note: string | null };
  /** A real question exists to re-ask, so "Ask again" can be offered. */
  canAskAgain?: boolean;
  /** A student message that re-asked a question, after a flag or using all papers; shown as "Asked again". */
  askedAgain?: boolean;
};

export type ResearchChatThread = { id: string; title: string; turns: ResearchChatTurn[] };

export type ProjectResearchChat = {
  id: string;
  title: string;
  updatedAt: Date;
  messageCount: number;
};

export function researchChatHref(projectId: string, sessionId?: string) {
  const query = sessionId ? "?" + new URLSearchParams({ chat: sessionId }) : "";
  return "/research/" + encodeURIComponent(projectId) + query + "#research-chat";
}
