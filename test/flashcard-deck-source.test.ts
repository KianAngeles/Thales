import { describe, expect, it } from "vitest";

// Two pure rules a hand-written deck makes reachable.
//
// Both are about the same thing: a deck used to be guaranteed a document and
// guaranteed at least six cards, because the only way to get one was an AI run
// over a document. Neither holds once a student can make an empty deck of
// their own, and the two places that assumed otherwise are here.

import { getFlashcardDeckSource } from "@/src/features/flashcards/domain/source";

describe("getFlashcardDeckSource", () => {
  it("points at the document a generated deck came from", () => {
    expect(
      getFlashcardDeckSource({
        document: { id: "doc-1", title: "Pharmacology notes" },
      }),
    ).toEqual({
      id: "doc-1",
      title: "Pharmacology notes",
      href: "/documents/doc-1",
    });
  });

  it("returns null for a deck the student wrote themselves", () => {
    // Null rather than a synthesised `{ title: "Made by you" }`: the fallback
    // is UI copy, and putting it here would make the library's search box
    // match a title no row holds.
    expect(getFlashcardDeckSource({ document: null })).toBeNull();
  });
});
