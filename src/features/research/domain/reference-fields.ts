import type { ResearchSource } from "@prisma/client";
import { readAuthors } from "./source-fields";

type ReferenceFields = Pick<
  ResearchSource,
  "title" | "authors" | "year" | "publication" | "publisher" | "volume" |
  "issue" | "pages" | "doi" | "url" | "metadataVerified"
>;

export type ReferenceSource = Pick<ReferenceFields, "title"> &
  Partial<Omit<ReferenceFields, "title">>;

export type ReferenceKind = "article" | "book" | "preprint" | "webpage";

export function cleanReferenceText(value: string | null | undefined): string {
  return value?.trim().replace(/\s+/g, " ") ?? "";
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

export function readReferenceDoi(value: string | null | undefined): string {
  const doi = (value?.trim() ?? "")
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "");
  return /^10\.\d{4,9}\/\S+$/i.test(doi) ? doi : "";
}

/**
 * A DOI in the one form every "same paper" check compares: lower case, with no
 * resolver or "doi:" prefix. Encoded slashes in a resolver URL are decoded; a
 * bare DOI is taken literally. Null when the value isn't a DOI.
 */
export function normalizeReferenceDoi(value: string | null | undefined): string | null {
  let candidate = value?.trim() ?? "";
  if (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(candidate)) {
    try {
      candidate = decodeURIComponent(new URL(candidate).pathname.slice(1));
    } catch {
      return null;
    }
  }
  return readReferenceDoi(candidate).toLowerCase() || null;
}

/** A paper's own page: its link when that is a web address, else its DOI's. */
export function paperPageUrl(url: string | null | undefined, doi: string | null | undefined): string | null {
  if (url && /^https?:\/\//i.test(url)) return url;
  const normalized = normalizeReferenceDoi(doi);
  return normalized ? "https://doi.org/" + normalized : null;
}

function readPages(value: string | null | undefined): string {
  return cleanReferenceText(value).replace(/^pp?\.\s*/i, "")
    .replace(/(?<=\d)\s*[-–]\s*(?=[A-Za-z]?\d)/g, "–");
}

export function readReferenceMetadata(source: ReferenceSource, kind?: ReferenceKind) {
  const publication = cleanReferenceText(source.publication);
  const publisher = cleanReferenceText(source.publisher);
  const url = httpUrl(source.url);
  const doi = readReferenceDoi(source.doi) || readReferenceDoi(url);
  const volume = cleanReferenceText(source.volume);
  const issue = cleanReferenceText(source.issue);
  const pages = readPages(source.pages);
  const title = cleanReferenceText(source.title);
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
      : publication || issue || (volume && !publisher)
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

export type ReferenceMetadata = ReturnType<typeof readReferenceMetadata>;
