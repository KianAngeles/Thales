// The four tabs of the document page, named once.
//
// Client-safe on purpose: the tab strip, the header's primary action, the
// Library panel's links and the server page that reads `?view=` all have to
// agree on these strings, and they sit on opposite sides of the server/client
// boundary.

export const DOCUMENT_VIEWS = ["summary", "original", "flashcards", "quiz"] as const;

export type DocumentView = (typeof DOCUMENT_VIEWS)[number];

/**
 * Where the old tabs went. Links, bookmarks and the notes form's redirect
 * from before the redesign still say these, and should land on the tab that
 * now holds the same thing rather than on the first one.
 */
const LEGACY_VIEWS: Record<string, DocumentView> = {
  overview: "summary",
  notes: "original",
  source: "original",
};

/** The tab a URL is asking for, or Summary. */
export function resolveDocumentView(value: string | undefined): DocumentView {
  const match = DOCUMENT_VIEWS.find((view) => view === value);

  if (match) {
    return match;
  }

  return (value && LEGACY_VIEWS[value]) || "summary";
}
