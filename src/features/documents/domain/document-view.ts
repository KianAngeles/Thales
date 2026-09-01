// The six panels of the document workspace, named once.
//
// Client-safe on purpose: the tab strip, the header's "Edit notes" shortcut,
// the sidebar's next-action button and the server page that reads `?view=`
// all have to agree on these strings, and they sit on opposite sides of the
// server/client boundary.

export const DOCUMENT_VIEWS = [
  "overview",
  "summary",
  "flashcards",
  "quiz",
  "notes",
  "source",
] as const;

export type DocumentView = (typeof DOCUMENT_VIEWS)[number];

/**
 * The tab a URL is asking for, or `overview`.
 *
 * `hasSource` is false for a document with no attached PDF, where the Source
 * tab is not rendered at all — a stale `?view=source` link must land somewhere
 * that exists rather than on an empty workspace.
 */
export function resolveDocumentView(
  value: string | undefined,
  { hasSource }: { hasSource: boolean },
): DocumentView {
  const match = DOCUMENT_VIEWS.find((view) => view === value);

  if (!match || (match === "source" && !hasSource)) {
    return "overview";
  }

  return match;
}
