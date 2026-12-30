import type { AiProvider } from "@prisma/client";
import { estimateUsage, type UsageEstimate } from "@/src/features/usage/domain/credits";

// What an ordinary chat message can cost, worked out from sizes alone, so the
// line under the message box can follow the chat in the browser. The routes
// take their hold through the same function (`estimateChatTurn`).

/** One document's share of a chat prompt, without its text. */
export type ChatDocumentSize = { chars: number; hasPdf: boolean };

/** The fixed prompt scaffolding every chat turn carries: rules, house-style example. */
const chatPromptOverheadChars = 2_400;

type ChatTurnSizes = {
  /** Whoever the hold is priced against. */
  provider: AiProvider;
  historyChars: number;
  /** The small window's text about the app and the library. */
  navigationChars?: number | undefined;
  document?: ChatDocumentSize | null | undefined;
};

export function estimateSizedChatTurn(input: ChatTurnSizes & { message: string }): UsageEstimate {
  return estimateUsage({
    provider: input.provider,
    promptChars:
      chatPromptOverheadChars +
      input.message.length +
      input.historyChars +
      (input.navigationChars ?? 0) +
      (input.document?.chars ?? 0),
    // The ceiling the chain actually passes for an answer.
    maxOutputTokens: 2_048,
    // The PDF is already in the document's size, which counts it or the
    // extraction rather than both.
    signals: {
      message: input.message,
      hasPdf: Boolean(input.document?.hasPdf),
    },
  });
}

/** The longest message the line speaks for. */
export const PRICED_MESSAGE_CHARS = 2_000;

// Asking for reasoning and showing code both raise the hold, so the message
// priced here does both: no other of this length holds more.
const dearestMessage = "compare ``` ".padEnd(PRICED_MESSAGE_CHARS, "x");

/**
 * What the next message can cost, up to the next 5: a guide, not a quote. The
 * message is charged at most its own hold, which is higher than this only for a
 * message longer than the one priced here, or one that itself reads a PDF and
 * finds more pages than its size suggested.
 */
export function chatMessagePrice(sizes: ChatTurnSizes) {
  return Math.ceil(estimateSizedChatTurn({ ...sizes, message: dearestMessage }).credits / 5) * 5;
}
