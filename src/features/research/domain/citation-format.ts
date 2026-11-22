import type { CitationStyle, ResearchSource } from "@prisma/client";
import { readAuthors, type SourceAuthor } from "./source-fields";

type ReferenceFields = Pick<
  ResearchSource,
  "title" | "authors" | "year" | "publication" | "publisher" | "volume" |
  "issue" | "pages" | "doi" | "url" | "metadataVerified"
>;

export type ReferenceSource = Pick<ReferenceFields, "title"> &
  Partial<Omit<ReferenceFields, "title">>;

export type ReferenceKind = "article" | "book" | "preprint" | "webpage";

export type ReferencePart =
  | { kind: "text" | "italic"; text: string }
  | { kind: "link"; text: string; href: string };

export type FormattedReference = {
  text: string;
  parts: ReferencePart[];
  missingFields: Array<"authors" | "year" | "title" | "source">;
  metadataVerified: boolean;
};

const plain = (text: string): ReferencePart => ({ kind: "text", text });
const italic = (text: string): ReferencePart => ({ kind: "italic", text });
const link = (text: string, href = text): ReferencePart => ({
  kind: "link",
  text,
  href,
});

function join(parts: ReferencePart[], separator: string): ReferencePart[] {
  return parts.filter((part) => part.text).flatMap((part, index) =>
    index === 0 ? [part] : [plain(separator), part],
  );
}

function sentence(parts: ReferencePart[]): ReferencePart[] {
  const content = parts.filter((part) => part.text);
  const last = content.at(-1);
  return !last || /[.!?…][”’]?$/u.test(last.text)
    ? content
    : [...content, plain(".")];
}

function sentences(...groups: ReferencePart[][]): ReferencePart[] {
  return groups.map(sentence).filter((group) => group.length > 0)
    .flatMap((group, index) => index === 0 ? group : [plain(" "), ...group]);
}

function quoted(title: string, punctuation: "." | ","): ReferencePart {
  const end = /[.!?…]$/u.test(title) ? "" : punctuation;
  return plain("“" + title + end + "”");
}

function clean(value: string | null | undefined): string {
  return value?.trim().replace(/\s+/g, " ") ?? "";
}

function initials(given: string): string {
  return given.split(/[\s.]+/u).map((word) =>
    word.split(/[-‐‑]/u).map((part) => {
      const initial = part.match(/\p{L}\p{M}*/u)?.[0];
      return initial ? initial.toUpperCase() + "." : "";
    }).filter(Boolean).join("-"),
  ).filter(Boolean).join(" ");
}

function inverted({ family, given }: SourceAuthor): string {
  return [family, clean(given)].filter(Boolean).join(", ");
}

function givenFirst({ family, given }: SourceAuthor): string {
  return [clean(given), family].filter(Boolean).join(" ");
}

function withLastConjunction(names: string[], conjunction: string): string {
  if (names.length <= 1) return names[0] ?? "";
  const separator = names.length === 2 && conjunction === "and" ? " " : ", ";
  return names.slice(0, -1).join(", ") + separator + conjunction + " " + names.at(-1);
}

function apaAuthors(authors: SourceAuthor[]): string {
  const names = authors.map(({ family, given }) =>
    [family, initials(given)].filter(Boolean).join(", "),
  );
  if (names.length > 20) {
    return names.slice(0, 19).join(", ") + ", . . . " + names.at(-1);
  }
  return withLastConjunction(names, "&");
}

function mlaAuthors([first, second, ...others]: SourceAuthor[]): string {
  if (!first) return "";
  if (others.length) return inverted(first) + ", et al.";
  return second ? inverted(first) + ", and " + givenFirst(second) : inverted(first);
}

function ieeeAuthors(authors: SourceAuthor[]): string {
  const names = authors.map(({ family, given }) =>
    [initials(given), family].filter(Boolean).join(" "),
  );
  return names.length > 6 ? names[0] + " et al." : withLastConjunction(names, "and");
}

function chicagoAuthors([first, ...others]: SourceAuthor[]): string {
  if (!first) return "";
  const names = [inverted(first), ...others.map(givenFirst)];
  if (names.length > 6) return names.slice(0, 3).join(", ") + ", et al.";
  if (names.length === 2 && first.given) return names.join(", and ");
  return withLastConjunction(names, "and");
}

function httpUrl(value: string | null | undefined): string {
  const candidate = value?.trim() ?? "";
  if (!/^https?:\/\/[^\s\\]+$/i.test(candidate)) return "";
  try {
    const url = new URL(candidate);
    return url.username || url.password ? "" : candidate;
  } catch {
    return "";
  }
}

function readDoi(value: string | null | undefined): string {
  const doi = (value?.trim() ?? "")
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "");
  return /^10\.\d{4,9}\/\S+$/i.test(doi) ? doi : "";
}

function doiUrl(doi: string): string {
  // A DOI suffix can contain characters that would otherwise start URL query
  // or fragment components. Leave existing percent escapes intact.
  return "https://doi.org/" + doi.replace(/[?#\\]/g, encodeURIComponent);
}

function readPages(value: string | null | undefined): string {
  return clean(value).replace(/^pp?\.\s*/i, "")
    .replace(/(?<=\d)\s*[-–]\s*(?=[A-Za-z]?\d)/g, "–");
}

function locator(label: string, value: string): string {
  return value ? label + " " + value : "";
}

function labeledPages(pages: string): string {
  return locator(/[,–]/u.test(pages) ? "pp." : "p.", pages);
}

function prepare(source: ReferenceSource, kind?: ReferenceKind) {
  const publication = clean(source.publication);
  const publisher = clean(source.publisher);
  const url = httpUrl(source.url);
  const doi = readDoi(source.doi) || readDoi(url);
  const volume = clean(source.volume);
  const issue = clean(source.issue);
  const pages = readPages(source.pages);
  const title = clean(source.title);
  const year = typeof source.year === "number" && Number.isInteger(source.year) &&
    source.year > 0 && source.year < 10_000 ? String(source.year) : "";
  const arxivDoiId = doi.match(/^10\.48550\/arxiv\.(.+)$/i)?.[1];
  const arxivUrlId = url.match(/^https?:\/\/(?:www\.)?arxiv\.org\/abs\/([^?#]+)(?:[?#]|$)/i)?.[1];
  const knownRepository = /^(arxiv|biorxiv|medrxiv|chemrxiv|psyarxiv)$/i.test(
    publication || publisher,
  );
  const arxivId = arxivDoiId ?? arxivUrlId;
  const referenceKind = kind ?? (
    knownRepository || arxivDoiId || (arxivUrlId && !(publication || publisher || volume || issue))
      ? "preprint"
      : publication || volume || issue
        ? "article"
        : publisher
          ? "book"
          : url
            ? "webpage"
            : "standalone"
  );

  return {
    authors: readAuthors(source.authors),
    title,
    year,
    publication,
    publisher,
    volume,
    issue,
    pages,
    doi,
    url,
    arxivId,
    kind: referenceKind,
  };
}

type PreparedReference = ReturnType<typeof prepare>;

function location({ doi, url }: PreparedReference): ReferencePart[] {
  if (doi) return [link(doiUrl(doi))];
  return url ? [link(url)] : [];
}

function apa(reference: PreparedReference): ReferencePart[] {
  const { authors, title, year, publication, publisher, volume, issue, pages, kind } = reference;
  const author = apaAuthors(authors);
  const titlePart = kind === "article" ? plain(title || "[no title]") : italic(title || "[no title]");
  const date = plain("(" + (year || "n.d.") + ")");
  let source = [plain(publication || publisher)];
  if (kind === "article") {
    source = publication ? [italic(publication)] : [];
    if (volume || issue) {
      if (source.length) source.push(plain(", "));
      if (volume) source.push(italic(volume));
      if (issue) source.push(plain("(" + issue + ")"));
    }
    if (pages) {
      if (source.length) source.push(plain(", "));
      source.push(plain(pages));
    }
  }

  const entry = author
    ? sentences([plain(author)], [date], [titlePart], source)
    : sentences([titlePart], [date], source);
  const target = location(reference);
  return target.length ? [...entry, plain(" "), ...target] : entry;
}

function mla(reference: PreparedReference): ReferencePart[] {
  const { authors, title, year, publication, publisher, volume, issue, pages, kind } = reference;
  const heading = kind === "book" || kind === "standalone"
    ? italic(title || "[no title]") : quoted(title || "[no title]", ".");
  const container = kind === "article" || kind === "preprint" || kind === "webpage"
    ? italic(publication || (kind === "article" ? "" : publisher))
    : plain(publisher || publication);
  return sentences([plain(mlaAuthors(authors))], [heading], join([
    container,
    plain(locator("vol.", volume)),
    plain(locator("no.", issue)),
    plain(year),
    plain(labeledPages(pages)),
    ...location(reference),
  ], ", "));
}

function ieee(reference: PreparedReference, number?: number): ReferencePart[] {
  const {
    authors, title, year, publication, publisher, volume, issue, pages, doi, url, arxivId, kind,
  } = reference;
  const author = plain(ieeeAuthors(authors));
  const sourceTitle = title || "[no title]";
  const doiPart = doi ? [plain("doi: "), link(doi, doiUrl(doi))] : [];
  const online = url && (!doi || readDoi(url).toLowerCase() !== doi.toLowerCase())
    ? [plain("[Online]. Available: "), link(url)] : [];
  const journal = join([
    italic(publication),
    plain(locator("vol.", volume)),
    plain(locator("no.", issue)),
    plain(labeledPages(pages)),
    plain(year),
  ], ", ");
  let entry: ReferencePart[];

  if (kind === "webpage") {
    entry = sentences(
      [author], [quoted(sourceTitle, ".")], [plain(publication || publisher)], [plain(year)], doiPart,
    );
  } else if (kind === "book" || kind === "standalone") {
    const imprint = join([
      plain(publisher || publication), plain(year), plain(labeledPages(pages)),
    ], ", ");
    entry = sentences(join([author, italic(sourceTitle)], ", "), imprint, doiPart);
  } else {
    const details = kind === "preprint"
      ? join([plain(year), plain(arxivId ? "arXiv:" + arxivId : publication || publisher)], ", ")
      : journal;
    const prefix = join([author, quoted(sourceTitle, details.length || doiPart.length ? "," : ".")], ", ");
    entry = sentence([
      ...prefix,
      ...(details.length ? [plain(" "), ...details] : []),
      ...(doiPart.length ? [plain(details.length ? ", " : " "), ...doiPart] : []),
    ]);
  }
  const numbering = number && Number.isSafeInteger(number) && number > 0
    ? [plain("[" + number + "] ")] : [];
  return [...numbering, ...entry, ...(online.length ? [plain(" "), ...online] : [])];
}

function chicago(reference: PreparedReference): ReferencePart[] {
  const { authors, title, year, publication, publisher, volume, issue, pages, kind } = reference;
  const author = chicagoAuthors(authors);
  const sourceTitle = title || "[no title]";
  const titlePart = kind === "article" || kind === "webpage"
    ? quoted(sourceTitle, ".") : italic(sourceTitle);
  const date = plain(year || "n.d.");
  const heading = author
    ? sentences([plain(author)], [date], [titlePart])
    : sentences([titlePart], [date]);
  let source: ReferencePart[] = [plain(publication || publisher)];

  if (kind === "article") {
    source = join([italic(publication), plain(volume)], " ");
    if (issue) source.push(plain((source.length ? ", " : "") + "no. " + issue));
    if (pages) source.push(plain((source.length ? ": " : "") + pages));
  } else if (kind === "preprint" && (publication || publisher)) {
    source = [plain("Preprint, "), italic(publication || publisher)];
  }

  return sentences(heading, source, location(reference));
}

/**
 * Format one stored reference. Chicago uses author–date (18th edition).
 * Preserve title casing as supplied: metadata does not identify proper names.
 * Missing-field signals live outside the citation so each style can use its
 * own no-date convention. IEEE numbering is supplied by the ordered list.
 */
export function formatReference(
  style: CitationStyle,
  source: ReferenceSource,
  options: { kind?: ReferenceKind; number?: number } = {},
): FormattedReference {
  const reference = prepare(source, options.kind);
  const parts = style === "APA7" ? apa(reference)
    : style === "MLA9" ? mla(reference)
      : style === "IEEE" ? ieee(reference, options.number)
        : chicago(reference);
  const missingFields: FormattedReference["missingFields"] = [];
  if (reference.authors.length === 0) missingFields.push("authors");
  if (!reference.year) missingFields.push("year");
  if (!reference.title) missingFields.push("title");
  if (!(reference.publication || reference.publisher || reference.doi || reference.url) ||
    (reference.kind === "article" && !reference.publication)) {
    missingFields.push("source");
  }
  return {
    text: parts.map((part) => part.text).join(""),
    parts,
    missingFields,
    metadataVerified: source.metadataVerified === true,
  };
}
