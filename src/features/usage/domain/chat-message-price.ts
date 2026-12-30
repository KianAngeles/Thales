import type { AiProvider } from "@prisma/client";
import { estimateUsage, type UsageEstimate } from "@/src/features/usage/domain/credits";
import { DEFAULT_ALLOWANCE_CREDITS } from "@/src/features/usage/domain/limits";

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

/**
 * The most a whole day can hold: the student's own allowance, or the standard
 * one when today's is smaller, since tomorrow opens with that.
 */
export function wholeDayCredits(allowanceCredits = 0) {
  return Math.max(allowanceCredits, DEFAULT_ALLOWANCE_CREDITS);
}

const attached = (hasPdf: boolean) => (hasPdf ? "PDF" : "document");

/**
 * Why a message can't be sent on any day because of what is attached to it.
 * Waiting for the reset wouldn't help, so this doesn't suggest it. The document
 * is to blame only when even the shortest message wouldn't fit, which is when
 * the line under the box says so.
 */
export function tooLongForOneMessage(
  input: { hasPdf: boolean; shortestCredits: number },
  credits: number,
  wholeDay: number,
) {
  const number = (value: number) => value.toLocaleString("en-US");
  const day = `and a whole day is ${number(wholeDay)}. Nothing was spent.`;

  if (input.shortestCredits <= wholeDay) {
    return `This question needs about ${number(credits)} credits with this ${attached(input.hasPdf)}, ${day} Try a shorter or simpler question.`;
  }

  return (
    `This ${attached(input.hasPdf)} is too long for one message: it needs about ${number(credits)} credits, ${day} ` +
    (input.hasPdf ? "Try a shorter PDF, or ask without this one." : "Try a shorter one, or ask without it.")
  );
}

/**
 * The same in the line under the box, or null when some message would fit. The
 * shortest one decides: the line's price is for a long message.
 */
export function tooLongLine(sizes: ChatTurnSizes, allowanceCredits: number | undefined) {
  const fits = !sizes.document
    || estimateSizedChatTurn({ ...sizes, message: "" }).credits <= wholeDayCredits(allowanceCredits);

  return fits ? null : `This ${attached(sizes.document!.hasPdf)} is too long for one message.`;
}
