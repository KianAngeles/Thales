// Field caps for a hand-written deck.
//
// In `domain/` rather than beside the actions because a `"use server"` module
// may export only async functions — exporting a constant there makes the whole
// module fail to load, reported as "The module has no exports at all", which
// names the symptom and not the cause. The create dialog needs the number for
// its `maxLength`, so it has to live somewhere the client can import.

/**
 * A deck title.
 *
 * 120 to match the document title cap, because a generated deck's title is
 * derived from one ("<document title> flashcards") and the two should not
 * disagree about what fits.
 */
export const MAX_FLASHCARD_DECK_TITLE = 120;
