import "server-only";

import type { CitationStyle, ResearchSourceState } from "@prisma/client";
import { formatReference, type FormattedReference, type ReferenceSource } from "@/src/features/research/domain/citation-format";
import { formatBibtex } from "@/src/features/research/domain/bibtex";
import { readAuthors, type SourceAuthor } from "@/src/features/research/domain/source-fields";
import { classifySectionCitations } from "@/src/features/research/domain/section-text";

type StoredReferenceSource = ReferenceSource & { id: string; state: ResearchSourceState };
type Ranked = { source: StoredReferenceSource; authors: SourceAuthor[] };

/** A project source the student has not cited in their own writing yet. */
export type UncitedSource = {
  id: string;
  title: string;
  /**
   * The in-text author form: "Chen", "Chen & Okafor" (APA) or "Chen and Okafor", "Chen et al.".
   * Null when the source has no authors: the row already shows the title, so it is not repeated.
   */
  authorLabel: string | null;
  year: number | null;
  /** The same labels a reference entry carries, such as "No authors". */
  issues: string[];
};

export type ReferenceEntry = ReturnType<typeof buildProjectReferences>["entries"][number];

const alphabetical = new Intl.Collator("en", { sensitivity: "base", numeric: true });
const issueLabels = { authors: "No authors", year: "No year", title: "No title", source: "Missing publication details" };

function byAuthorThenYear(left: Ranked, right: Ranked) {
  const a = left.source;
  const b = right.source;
  return alphabetical.compare(left.authors[0]?.family ?? a.title, right.authors[0]?.family ?? b.title) ||
    alphabetical.compare(left.authors.map((author) => author.given + " " + author.family).join(" "),
      right.authors.map((author) => author.given + " " + author.family).join(" ")) ||
    (a.year ?? 0) - (b.year ?? 0) ||
    alphabetical.compare(a.title, b.title);
}

function displayedAuthor(style: CitationStyle, { source, authors }: Ranked) {
  const shortName = authors[0]?.family ?? source.title;
  return authors.length > 2 ? shortName + " et al."
    : authors.length === 2 ? shortName + (style === "APA7" ? " & " : " and ") + authors[1].family
      : shortName;
}

function referenceIssues(formatted: FormattedReference) {
  return [
    ...(formatted.metadataVerified ? [] : ["Unconfirmed metadata"]),
    ...formatted.missingFields.map((field) => issueLabels[field]),
  ];
}

/**
 * The References list: every source cited in the student's own writing, and
 * nothing else. A citation counts only in `studentContent`, never in the AI
 * column, and a cited source is listed even if it was later marked EXCLUDED.
 * Every other non-excluded source comes back in `uncited`, so it stays in view
 * without reaching the References list, BibTeX or the paper export.
 */
export function buildProjectReferences(
  style: CitationStyle,
  sources: readonly StoredReferenceSource[],
  sections: readonly { studentContent: string }[],
) {
  const ids = new Set(sources.map(({ id }) => id));
  const citationOrder = new Map<string, number>();
  for (const section of sections) {
    for (const id of classifySectionCitations(section.studentContent, ids).resolved) {
      if (!citationOrder.has(id)) citationOrder.set(id, citationOrder.size);
    }
  }
  const ranked = sources.map((source): Ranked => ({ source, authors: readAuthors(source.authors) }));
  const selected = ranked.filter(({ source }) => citationOrder.has(source.id));

  if (style === "IEEE") {
    selected.sort((left, right) => citationOrder.get(left.source.id)! - citationOrder.get(right.source.id)!);
  } else {
    selected.sort(byAuthorThenYear);
  }

  const entries = selected.map((item, index) => {
    const { source } = item;
    const number = index + 1;
    const author = displayedAuthor(style, item);
    const date = source.year ?? "n.d.";
    const citation = style === "IEEE" ? "[" + number + "]"
      : style === "MLA9" ? "(" + author + ")"
        : "(" + author + (style === "APA7" ? ", " : " ") + date + ")";
    const formatted = formatReference(style, source, { number });
    return {
      id: source.id,
      number,
      citation,
      ...formatted,
      issues: referenceIssues(formatted),
    };
  });

  const uncited = ranked
    .filter(({ source }) => !citationOrder.has(source.id) && source.state !== "EXCLUDED")
    .sort(byAuthorThenYear)
    .map((item): UncitedSource => ({
      id: item.source.id,
      title: item.source.title,
      authorLabel: item.authors.length ? displayedAuthor(style, item) : null,
      year: item.source.year ?? null,
      issues: referenceIssues(formatReference(style, item.source)),
    }));

  return { entries, uncited, bibtex: () => formatBibtex(selected.map(({ source }) => source)) };
}
