export type ResearchChatTurn = {
  role: "user" | "assistant";
  text: string;
  provider?: string;
  model?: string;
};

export type ResearchChatThread = { id: string; title: string; turns: ResearchChatTurn[] };

export type ProjectResearchChat = {
  id: string;
  title: string;
  updatedAt: Date;
  messageCount: number;
};

export function researchChatHref(projectId: string, sessionId?: string) {
  const params = new URLSearchParams({ tab: "synthesis" });
  if (sessionId) params.set("chat", sessionId);
  return "/research/" + encodeURIComponent(projectId) + "?" + params + "#research-chat";
}
