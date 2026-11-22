import "server-only";

import type { CitationStyle, ResearchSourceState } from "@prisma/client";
import { formatReference, type ReferenceSource } from "@/src/features/research/domain/citation-format";
import { formatBibtex } from "@/src/features/research/domain/bibtex";
import { readAuthors } from "@/src/features/research/domain/source-fields";
import { classifySectionCitations } from "@/src/features/research/domain/section-text";

type StoredReferenceSource = ReferenceSource & { id: string; state: ResearchSourceState };

const alphabetical = new Intl.Collator("en", { sensitivity: "base", numeric: true });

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
  const selected = sources
    .filter((source) => source.state !== "EXCLUDED" || citationOrder.has(source.id))
    .map((source) => ({ source, authors: readAuthors(source.authors) }));

  if (style === "IEEE") {
    selected.sort((left, right) =>
      (citationOrder.get(left.source.id) ?? Number.MAX_SAFE_INTEGER) -
      (citationOrder.get(right.source.id) ?? Number.MAX_SAFE_INTEGER),
    );
  } else {
    selected.sort((left, right) => {
      const a = left.source;
      const b = right.source;
      return alphabetical.compare(left.authors[0]?.family ?? a.title, right.authors[0]?.family ?? b.title) ||
        alphabetical.compare(left.authors.map((author) => author.given + " " + author.family).join(" "),
          right.authors.map((author) => author.given + " " + author.family).join(" ")) ||
        (a.year ?? 0) - (b.year ?? 0) ||
        alphabetical.compare(a.title, b.title);
    });
  }

  const entries = selected.map(({ source, authors }, index) => {
    const number = index + 1;
    const shortName = authors[0]?.family ?? source.title;
    const displayedAuthor = authors.length > 2 ? shortName + " et al."
      : authors.length === 2 ? shortName + (style === "APA7" ? " & " : " and ") + authors[1].family
        : shortName;
    const date = source.year ?? "n.d.";
    const citation = style === "IEEE" ? "[" + number + "]"
      : style === "MLA9" ? "(" + displayedAuthor + ")"
        : "(" + displayedAuthor + (style === "APA7" ? ", " : " ") + date + ")";
    const formatted = formatReference(style, source, { number });
    const issueLabels = { authors: "No authors", year: "No year", title: "No title", source: "Missing publication details" };
    const issues = [
      ...(formatted.metadataVerified ? [] : ["Unconfirmed metadata"]),
      ...formatted.missingFields.map((field) => issueLabels[field]),
    ];
    return {
      id: source.id,
      number,
      citation,
      ...formatted,
      issues,
    };
  });

  return { entries, bibtex: () => formatBibtex(selected.map(({ source }) => source)) };
}
