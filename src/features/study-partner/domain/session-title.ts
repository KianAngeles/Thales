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
 */
export function buildSessionTitle(message: string) {
  const normalized = message.replace(/\s+/g, " ").trim();

  if (normalized.length <= 64) {
    return normalized;
  }

  return `${normalized.slice(0, 61).trimEnd()}...`;
}
