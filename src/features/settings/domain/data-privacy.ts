// The shared vocabulary of the destructive settings rows, kept out of
// `src/features/settings/actions/data-privacy.ts` because a `"use server"` module may export
// only server functions. A constant or a type exported alongside them makes
// the whole module fail to load, which is why these live here and not next to
// the actions that use them.

export type DestructiveResult = {
  message?: string;
  ok?: boolean;
  /** Objects the database released but Storage would not, reported rather than swallowed. */
  storageWarningCount?: number;
  deletedCount?: number;
};

// What the user has to type before the button will do anything. Lower case and
// unpunctuated on purpose: a phrase someone has to reproduce exactly is a
// confirmation, and a phrase they have to reproduce exactly *with shift held*
// is a puzzle. Compared case-insensitively on both sides.
export const CLEAR_CHATS_PHRASE = "clear chats";
export const DELETE_DATA_PHRASE = "delete my study data";
export const DELETE_ACCOUNT_PHRASE = "delete my account";

export function phraseMatches(typed: string, expected: string) {
  return typed.trim().toLowerCase() === expected;
}
