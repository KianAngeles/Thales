/**
 * A conversation's title, taken from its opening message.
 *
 * Written twice, identically: once in the study-partner action and once in the
 * streaming route, because a session can be started from either. Pure string
 * work with no server dependency, so it belongs in domain/ where both can
 * reach it.
 *
 * Whitespace is collapsed before measuring, so a message that opens with a
 * pasted block of newlines does not produce a title that is mostly nothing.
 *
 * Empty when the message has nothing to read, such as an invisible character
 * alone. Each caller has its own name for that.
 */
export function buildSessionTitle(message: string) {
  const normalized = message.replace(/\s+/g, " ").trim();

  if (!/[^\s\p{Cc}\p{Cf}]/u.test(normalized)) {
    return "";
  }

  if (normalized.length <= 64) {
    return normalized;
  }

  // The first half of an emoji cut in two can't be saved.
  return `${normalized.slice(0, 61).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}...`;
}
