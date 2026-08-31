/**
 * What the app calls the student.
 *
 * A salutation rather than a handle: it is never shown to anyone else, so
 * there is nothing here about uniqueness, reserved words, or impersonation.
 * Null is the normal state and means "use the email address".
 */

/**
 * Long enough for a full name, short enough that the sidebar and the chat
 * prompt can both take it without a truncation rule of their own.
 */
export const DISPLAY_NAME_MAX_LENGTH = 40;

/**
 * Trim a submitted name down to what gets stored, or null to clear it.
 *
 * Whitespace is collapsed rather than merely trimmed, because this string is
 * interpolated into the Study Partner's system prompt. A name carrying
 * newlines could add what reads as a new instruction line to that prompt; with
 * runs of whitespace flattened and the length capped, it can only ever be one
 * short phrase on the line it belongs to. The stakes are low — the only
 * conversations affected are the author's own — but the fix is one regex.
 */
export function normalizeDisplayName(raw: string): string | null {
  const collapsed = raw.replace(/\s+/g, " ").trim();

  if (!collapsed) {
    return null;
  }

  return collapsed.slice(0, DISPLAY_NAME_MAX_LENGTH);
}

/**
 * What to print for a user in the chrome. The email is the fallback because it
 * is the one label every account is guaranteed to have.
 */
export function displayNameOrEmail(
  displayName: string | null | undefined,
  email: string,
) {
  return displayName ?? email;
}
