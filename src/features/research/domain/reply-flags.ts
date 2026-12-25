import type { ChatReplyFlagReason } from "@prisma/client";

export const REPLY_FLAG_LABELS: Record<ChatReplyFlagReason, string> = {
  NOT_WHAT_PAPER_SAYS: "Not what the paper says",
  NO_SOURCE: "No source for this claim",
  WRONG_PAPER: "Wrong paper cited",
  UNCLEAR: "Unclear or off-topic",
  OTHER: "Something else",
};

export const REPLY_FLAG_REASONS = Object.keys(REPLY_FLAG_LABELS) as ChatReplyFlagReason[];

/** The messages route's intent for re-asking a flagged reply. */
export const ASK_AGAIN_INTENT = "ask-again";

/** The messages route's intent for re-asking a question with every paper's notes. No flag needed. */
export const ASK_ALL_INTENT = "ask-all";

export const MAX_FLAG_NOTE = 500;
/** Snapshot caps, so a flag never stores an unbounded chat message. */
export const MAX_FLAG_QUESTION = 2000;
export const MAX_FLAG_REPLY = 8000;

export function isReplyFlagReason(value: unknown): value is ChatReplyFlagReason {
  return typeof value === "string" && Object.hasOwn(REPLY_FLAG_LABELS, value);
}

/** What the model reads in place of a flagged reply. The note is never part of it. */
export function replyFlagNotice(reason: ChatReplyFlagReason) {
  return `[An earlier answer here was flagged by the student (${REPLY_FLAG_LABELS[reason]}) and should not be relied on.]`;
}
