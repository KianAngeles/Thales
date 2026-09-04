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
  /** Documents removed by the study-data sweep. */
  deletedCount?: number;
  /** Research projects removed by the same sweep, counted separately. */
  deletedProjectCount?: number;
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

function plural(count: number, singular: string) {
  return `${count} ${count === 1 ? singular : `${singular}s`}`;
}

/**
 * What the toast says after "Delete study data" succeeds.
 *
 * Here rather than inline in the row because the sentence has to stay honest
 * as the sweep grows. It counted documents alone until research projects
 * joined it, at which point an account with projects and no documents was
 * told nothing had been deleted while its thesis was going.
 */
export function describeStudyDataDeletion({
  deletedCount = 0,
  deletedProjectCount = 0,
}: {
  deletedCount?: number;
  deletedProjectCount?: number;
}) {
  if (deletedCount === 0 && deletedProjectCount === 0) {
    return "There was no study data to delete.";
  }

  if (deletedProjectCount === 0) {
    return `${plural(deletedCount, "document")} and everything generated from ${
      deletedCount === 1 ? "it" : "them"
    } are gone.`;
  }

  if (deletedCount === 0) {
    return `${plural(deletedProjectCount, "research project")} ${
      deletedProjectCount === 1 ? "is" : "are"
    } gone.`;
  }

  return `${plural(deletedCount, "document")} and ${plural(
    deletedProjectCount,
    "research project",
  )} are gone, along with everything generated from them.`;
}
