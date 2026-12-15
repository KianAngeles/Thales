/**
 * What a research chat question carries of the conversation so far. Long
 * chats should not cost more per question than short ones, so the history is
 * trimmed without a model call: the last 3 exchanges go whole, older replies
 * are shortened (older questions stay whole), and the total is capped by
 * dropping the oldest messages, never one of the last 2 exchanges.
 */

/** The last 3 exchanges, sent word for word. */
export const HISTORY_FULL_MESSAGES = 6;
/** An older reply keeps this many characters at most, plus "…". */
export const HISTORY_OLDER_REPLY_CHARS = 400;
/** The most history one question carries. */
export const HISTORY_MAX_CHARS = 6_000;
/** The last 2 exchanges are never dropped, even over the cap. */
export const HISTORY_PROTECTED_MESSAGES = 4;

const whitespace = /\s/;
// "[S2", "[S2.3", "[@id": the start of a citation label, not ordinary brackets.
const labelStart = /^\[\s*(?:@|S\d)/i;

/**
 * The first 400 characters at a word boundary, ending "…". The label check
 * runs on the chosen end, after the step back to a space, since a label can
 * hold spaces ("[S1, S2]"): a citation label left open moves the cut before
 * its "[", so no half label like "[S1," is left. Other brackets don't move it.
 */
function shortenReply(content: string): string {
  if (content.length <= HISTORY_OLDER_REPLY_CHARS) return content;
  let end = HISTORY_OLDER_REPLY_CHARS;
  if (!whitespace.test(content[end] ?? "")) {
    const head = content.slice(0, end);
    const space = Math.max(head.lastIndexOf(" "), head.lastIndexOf("\n"), head.lastIndexOf("\t"));
    if (space > 0) end = space;
  }
  const head = content.slice(0, end);
  const open = head.lastIndexOf("[");
  if (open !== -1 && !head.includes("]", open) && labelStart.test(content.slice(open))) end = open;
  return content.slice(0, end).trimEnd() + "…";
}

export function historyChars(history: readonly { content: string }[]): number {
  return history.reduce((total, entry) => total + entry.content.length, 0);
}

/**
 * Oldest first in, oldest first out. A chat of 6 messages or fewer within the
 * cap is returned as it was; the cap applies to every history (spec).
 */
export function trimHistory<T extends { role: "USER" | "ASSISTANT"; content: string }>(history: readonly T[]): T[] {
  const olderCount = Math.max(0, history.length - HISTORY_FULL_MESSAGES);
  const trimmed = history.map((entry, index) =>
    index < olderCount && entry.role === "ASSISTANT" && entry.content.length > HISTORY_OLDER_REPLY_CHARS
      ? { ...entry, content: shortenReply(entry.content) }
      : entry,
  );

  let total = historyChars(trimmed);
  let start = 0;
  while (total > HISTORY_MAX_CHARS && trimmed.length - start > HISTORY_PROTECTED_MESSAGES) {
    total -= trimmed[start].content.length;
    start += 1;
  }
  return trimmed.slice(start);
}
