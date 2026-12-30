import "server-only";

import type { ResearchChatContext } from "@/src/features/research/server/research-chat";
import type { ResearchHistory } from "@/src/features/research/server/chat-history";
import { turnFits } from "@/src/features/study-partner/server/draft-prompt";
import { isGeminiUsedUp } from "@/src/features/usage/server/gemini-day";
import { isGeminiConfigured } from "@/src/lib/ai/gemini/client";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import { getGroqProvider, getOpenRouterProvider } from "@/src/lib/ai/providers/index";

// What one project chat turn will send. Decided before the turn is priced, so
// the quote, the hold and the request are all about the same papers.

/** Every project chat turn, whatever the student's setting: see the route. */
export const RESEARCH_CHAT_GROUNDING = "strict" as const;

/** The papers of one turn, with the history numbered to match them. */
export type ResearchChatRequest = {
  context: ResearchChatContext;
  document: AiDocumentContext;
  history: ResearchHistory;
};

export type ResearchChatPlan = {
  full: ResearchChatRequest;
  /** Fewer whole papers each time, for a provider that cannot take `full`. */
  smaller: () => ResearchChatRequest[];
  /** What the providers open to this student can be sent. Null when none can take even the fewest papers. */
  sent: ResearchChatRequest | null;
  /**
   * Planned without Gemini only because its count couldn't be read. A price can't
   * be named from it, and nothing to send doesn't mean the request is too large.
   */
  countUnread: boolean;
};

export async function planResearchChat(input: {
  userId: string;
  message: string;
  context: ResearchChatContext;
  historyFor: (context: ResearchChatContext) => ResearchHistory;
}): Promise<ResearchChatPlan> {
  const requestFor = (context: ResearchChatContext): ResearchChatRequest => ({
    context,
    document: context.document,
    history: input.historyFor(context),
  });
  const full = requestFor(input.context);
  let built: ResearchChatRequest[] | undefined;
  const smaller = () => (built ??= (input.context.smaller?.() ?? []).map(requestFor));

  // OpenRouter first: it has no cap, so nothing has to be measured when it is there.
  const providers = [getOpenRouterProvider(), getGroqProvider()].filter((provider) => provider !== null);
  const fits = (request: ResearchChatRequest) => providers.some((provider) => turnFits(provider, {
    message: input.message,
    history: request.history,
    document: request.document,
    grounding: RESEARCH_CHAT_GROUNDING,
  }));

  let countUnread = false;
  const geminiIsOpen = async () => {
    if (!isGeminiConfigured()) return false;

    try {
      return !(await isGeminiUsedUp(input.userId));
    } catch (error) {
      // As if used up: the next AI can still answer, with the papers it can take.
      console.error("[research.chat] could not read the count of Google AI requests:", error);
      countUnread = true;
      return false;
    }
  };

  // Gemini takes any request while it has some left for this student. With no
  // provider but Gemini there is nothing to fit: the meter refuses at the limit.
  const whole = providers.length === 0 || fits(full) || (await geminiIsOpen());

  return { full, smaller, sent: whole ? full : smaller().find(fits) ?? null, countUnread };
}
