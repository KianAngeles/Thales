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
  interrupted?: boolean;
  card?: ResearchChatTurnCard;
  /** Id of the stored assistant message; set on card turns. */
  messageId?: string;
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
