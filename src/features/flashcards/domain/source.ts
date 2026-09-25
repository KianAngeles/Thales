// A deck is written from one document, or from nothing at all — the student
// made it and fills it themselves. Everything that displays a deck needs a
// name for that source and somewhere to link back to, so the choice is
// resolved here once rather than at each of the eight call sites.
//
// Kept out of server/flashcards.ts deliberately, for the reason
// quizzes/domain/source.ts gives for the same split: this is the one piece of
// that module the client needs, and it reaches Prisma — importing it from a
// client component pulls the Postgres driver into the browser bundle.

export type FlashcardDeckSource = {
  id: string;
  title: string;
  href: string;
};

/**
 * Where a deck came from, or null when the student made it.
 *
 * Null rather than a stand-in `{ title: "Made by you" }`: that string is UI
 * copy, and synthesising it here would make the library's search box match a
 * title no row holds. There is no `kind` discriminant either, unlike the quiz
 * version — a flashcard deck has one possible source, so null carries the
 * whole distinction and callers read `source ? link : plain copy`.
 */
export function getFlashcardDeckSource(deck: {
  document: { id: string; title: string } | null;
}): FlashcardDeckSource | null {
  return deck.document
    ? {
        id: deck.document.id,
        title: deck.document.title,
        href: `/documents/${deck.document.id}`,
      }
    : null;
}

/**
 * Whether a whole deck has stuck — which an empty one has not.
 *
 * The library filtered on `mastered < total` to exclude decks that had not,
 * and `0 < 0` is false, so a deck with nothing in it counted as mastered. That
 * was unreachable while the only way to get a deck was a generation run that
 * produced at least six cards. A hand-written deck starts empty, so it is the
 * first state the student sees.
 *
 * Takes the two counts rather than a whole `DeckSummary` so the rule can be
 * stated — and tested — without building one.
 */
export function isDeckMastered(summary: {
  total: number;
  mastered: number;
}): boolean {
  return summary.total > 0 && summary.mastered === summary.total;
}
