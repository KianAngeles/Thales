// Safe readers for `ResearchSource`'s Json columns — currently `authors`.
//
// The `readProgressEventMetadata` contract, for the reason every other reader
// here has it: a Json column has no schema behind it, so what comes back is
// genuinely unknown, and a row that throws takes down the list that would let
// the student fix it.

export type SourceAuthor = {
  family: string;
  /** May be empty: some citations carry a family name and nothing else. */
  given: string;
};

export function readAuthors(value: unknown): SourceAuthor[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const authors: SourceAuthor[] = [];

  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }

    const record = entry as Record<string, unknown>;
    const family = typeof record.family === "string" ? record.family.trim() : "";

    // No family name means no citation style can render it, so the entry is
    // dropped rather than shown as a blank line in a reference list.
    if (!family) {
      continue;
    }

    authors.push({
      family,
      given: typeof record.given === "string" ? record.given.trim() : "",
    });
  }

  return authors;
}

/**
 * Authors as a reading line — not a citation.
 *
 * Full formatting per style is `citation-format.ts`'s job in R3 and depends on
 * the project's `citationStyle`. This is the row label: enough to recognise
 * the paper at a glance, and honest about how many are hidden.
 */
export function formatAuthorList(authors: SourceAuthor[]): string {
  if (authors.length === 0) {
    return "";
  }

  if (authors.length === 1) {
    return authors[0].family;
  }

  if (authors.length === 2) {
    return `${authors[0].family} and ${authors[1].family}`;
  }

  return `${authors[0].family} and ${authors.length - 1} others`;
}
