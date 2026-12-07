import "server-only";

import { z } from "zod";
import { pmcidFrom } from "@/src/features/research/domain/pmcid";
import { cleanReferenceText, readReferenceDoi } from "@/src/features/research/domain/reference-fields";
import type { ScholarAuthor, ScholarPdfLink, ScholarProvider, ScholarResult } from "@/src/features/research/domain/scholar";
import { createLogger } from "@/src/lib/logger";

const log = createLogger("research.scholar");
const doiResolver = /^https?:\/\/(?:dx\.)?doi\.org\//i;
const yearSchema = z.number().int().min(1).max(9999);
const textField = z.string().nullish();
const countField = z.number().int().nonnegative().nullish();
const titleField = z.string().trim().min(1);
const typeAliases = new Map([
  ["article", "journal-article"],
  ["journalarticle", "journal-article"],
  ["booksection", "book-chapter"],
  ["chapter", "book-chapter"],
  ["review", "review"],
  ["preprint", "preprint"],
  ["conference", "proceedings-article"],
]);

function text(value: string | null | undefined) {
  return cleanReferenceText(value) || null;
}

export function normalizeDoi(value: string | null | undefined): string | null {
  let candidate = value?.trim() ?? "";
  if (doiResolver.test(candidate)) {
    // Encoded slashes are allowed in resolver URLs; a bare DOI is literal.
    try {
      candidate = decodeURIComponent(new URL(candidate).pathname.slice(1));
    } catch {
      return null;
    }
  }
  return readReferenceDoi(candidate).toLowerCase() || null;
}

const invertedIndex = z.record(z.string().regex(/^\S+$/), z.array(z.number().int().nonnegative()).min(1));
const MAX_ABSTRACT_TOKENS = 20_000;

export function reconstructOpenAlexAbstract(value: unknown): string | null {
  const parsed = invertedIndex.safeParse(value);
  if (!parsed.success) return null;

  const words: string[] = [];
  let count = 0;
  for (const [word, positions] of Object.entries(parsed.data)) {
    for (const position of positions) {
      if (position >= MAX_ABSTRACT_TOKENS || words[position] !== undefined) return null;
      words[position] = word;
      count++;
    }
  }
  // The index is zero-based; equal counts imply no gaps after rejecting overlaps.
  return count > 0 && count === words.length ? words.join(" ") : null;
}

export function normalizeScholarAuthor(
  value: string | { family?: string | null; given?: string | null; name?: string | null },
): ScholarAuthor | null {
  if (typeof value === "string") {
    const family = text(value);
    return family ? { family, given: null } : null;
  }

  const family = text(value.family);
  if (family) return { family, given: text(value.given) };
  // Crossref can supply a collective name or one unsplit name.
  return normalizeScholarAuthor(text(value.name) ?? text(value.given) ?? "");
}

const crossrefDate = z.object({ "date-parts": z.array(z.array(z.unknown())) });

export function readCrossrefYear(...dates: unknown[]): number | null {
  for (const date of dates) {
    const result = crossrefDate.safeParse(date);
    if (!result.success) continue;
    const year = yearSchema.safeParse(result.data["date-parts"][0]?.[0]);
    if (year.success) return year.data;
  }
  return null;
}

export function normalizeScholarType(value: string | null | undefined): string | null {
  const type = text(value);
  return type ? typeAliases.get(type.toLowerCase()) ?? type : null;
}

function authors<T>(values: readonly T[] | null | undefined, name: (author: T) => ScholarAuthor | null) {
  return (values ?? []).map(name).filter((author) => author !== null);
}

function httpUrl(value: string | null | undefined, httpsOnly = false): string | null {
  if (!value || !/^https?:\/\/[^\s\\]+$/i.test(value.trim())) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || (httpsOnly && url.protocol !== "https:")) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Only set when there are links, so results without any keep their old shape. */
function withLinks(links: ScholarPdfLink[]) {
  return links.length ? { pdfLinks: links } : {};
}

function doiLandingUrl(doi: string | null) {
  return doi ? "https://doi.org/" + doi.split("/").map(encodeURIComponent).join("/") : null;
}

function result(
  provider: ScholarProvider,
  externalId: string,
  fields: Omit<ScholarResult, "key" | "provider" | "externalId">,
): ScholarResult {
  return { key: provider + ":" + externalId, provider, externalId, ...fields };
}

const location = z.object({
  landing_page_url: textField,
  pdf_url: textField,
  license: textField,
  is_oa: z.boolean().nullish(),
  source: z.object({ display_name: textField, type: textField }).nullish(),
});

/** Most PDF locations kept per result: the import tries four, after adding Unpaywall's. */
const MAX_PDF_LINKS = 6;

const openAlexWork = z.object({
  id: z.string().trim().regex(/^(?:https:\/\/openalex\.org\/)?W\d+$/i),
  title: titleField,
  doi: textField,
  publication_year: yearSchema.nullish(),
  type: textField,
  cited_by_count: countField,
  authorships: z.array(z.object({
    raw_author_name: textField,
    author: z.object({ display_name: textField }).nullish(),
  })).nullish(),
  abstract_inverted_index: z.unknown().optional(),
  primary_location: location.nullish(),
  best_oa_location: location.nullish(),
  locations: z.array(z.unknown()).nullish(),
  open_access: z.object({ is_oa: z.boolean().nullish() }).nullish(),
  ids: z.object({ pmcid: z.string().nullish() }).passthrough().nullish(),
});

/** The best open location first, then every other open one with a PDF; each keeps its own licence. */
function openAlexPdfLinks(best: z.infer<typeof location> | null | undefined, locations: unknown[] | null | undefined) {
  const others = (locations ?? []).flatMap((item) => {
    const parsed = location.safeParse(item);
    return parsed.success && parsed.data.is_oa === true ? [parsed.data] : [];
  });
  const links: ScholarPdfLink[] = [];
  for (const place of [...(best && best.is_oa !== false ? [best] : []), ...others]) {
    const url = httpUrl(place.pdf_url, true);
    if (!url || links.some((link) => link.url === url)) continue;
    links.push({ url, license: text(place.license), repository: text(place.source?.type) === "repository" });
    if (links.length === MAX_PDF_LINKS) break;
  }
  return links;
}

function normalizeOpenAlex(payload: unknown) {
  const parsed = openAlexWork.safeParse(payload);
  if (!parsed.success) return null;
  const work = parsed.data;
  const externalId = work.id.slice(work.id.lastIndexOf("/") + 1).toUpperCase();
  const doi = normalizeDoi(work.doi);
  const best = work.best_oa_location;
  const primary = work.primary_location;
  const bestPdf = best?.is_oa !== false ? httpUrl(best?.pdf_url, true) : null;
  const pdfUrl = bestPdf ?? (primary?.is_oa === true ? httpUrl(primary.pdf_url, true) : null);
  return result("openalex", externalId, {
    doi,
    title: work.title,
    authors: authors(work.authorships, (item) =>
      normalizeScholarAuthor(text(item.raw_author_name) ?? item.author?.display_name ?? "")),
    year: work.publication_year ?? null,
    publication: text(primary?.source?.display_name),
    type: normalizeScholarType(work.type),
    abstract: reconstructOpenAlexAbstract(work.abstract_inverted_index),
    citedByCount: work.cited_by_count ?? null,
    isOpenAccess: work.open_access?.is_oa === true || primary?.is_oa === true ||
      Boolean(best && best.is_oa !== false),
    pdfUrl,
    pdfReuseLicense: pdfUrl ? text(bestPdf ? best?.license : primary?.license) : null,
    ...withLinks(openAlexPdfLinks(best, work.locations)),
    ...(pmcidFrom(work.ids?.pmcid) ? { pmcid: pmcidFrom(work.ids?.pmcid) } : {}),
    landingUrl: httpUrl(primary?.landing_page_url) ?? doiLandingUrl(doi) ??
      httpUrl(best?.landing_page_url) ?? "https://openalex.org/" + externalId,
  });
}

const crossrefWork = z.object({
  DOI: titleField,
  title: z.array(z.string()),
  author: z.array(z.object({ family: textField, given: textField, name: textField })).nullish(),
  published: z.unknown().optional(),
  "published-print": z.unknown().optional(),
  "published-online": z.unknown().optional(),
  issued: z.unknown().optional(),
  "container-title": z.array(z.string()).nullish(),
  type: textField,
  subtype: textField,
  publisher: textField,
  volume: textField,
  issue: textField,
  page: textField,
  abstract: textField,
  "is-referenced-by-count": countField,
  URL: textField,
});

const xmlEntities = new Map([["amp", "&"], ["lt", "<"], ["gt", ">"], ["apos", "'"], ["quot", '"']]);

/** Reduce JATS markup to plain text without evaluating any XML declarations. */
export function normalizeCrossrefAbstract(value: string | null | undefined): string | null {
  if (!value || /<!DOCTYPE|<!ENTITY/i.test(value)) return null;
  const plain = value
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/(?:jats:)?(?:p|sec|title|list-item)\s*>/gi, " ")
    .replace(/<\/?[A-Za-z][\w:.-]*(?:\s(?:"[^"]*"|'[^']*'|[^'"<>])*)?\/?>/g, "");
  return text(plain.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|apos|quot);/gi, (entity, token: string) => {
    if (!token.startsWith("#")) return xmlEntities.get(token.toLowerCase()) ?? entity;
    const hex = token[1].toLowerCase() === "x";
    const code = Number.parseInt(token.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code) : entity;
  }));
}

function firstText(values: readonly string[] | null | undefined): string | null {
  return values?.map(text).find((value) => value !== null) ?? null;
}

function normalizeCrossref(payload: unknown) {
  const parsed = crossrefWork.safeParse(payload);
  if (!parsed.success) return null;
  const work = parsed.data;
  const doi = normalizeDoi(work.DOI);
  const title = firstText(work.title);
  if (!doi || !title) return null;

  return result("crossref", doi, {
    doi,
    title,
    authors: authors(work.author, normalizeScholarAuthor),
    year: readCrossrefYear(work.published, work.issued, work["published-print"], work["published-online"]),
    publication: firstText(work["container-title"]),
    publisher: text(work.publisher),
    volume: text(work.volume),
    issue: text(work.issue),
    pages: text(work.page),
    type: work.type === "posted-content" && work.subtype === "preprint" ? "preprint" : normalizeScholarType(work.type),
    abstract: normalizeCrossrefAbstract(work.abstract),
    citedByCount: work["is-referenced-by-count"] ?? null,
    // Crossref TDM links are not evidence that a PDF is openly available.
    isOpenAccess: false,
    pdfUrl: null,
    landingUrl: httpUrl(work.URL) ?? doiLandingUrl(doi),
  });
}

const semanticWork = z.object({
  paperId: titleField,
  title: titleField,
  externalIds: z.object({ DOI: textField }).nullish(),
  authors: z.array(z.object({ name: textField })).nullish(),
  year: yearSchema.nullish(),
  venue: textField,
  journal: z.object({ name: textField }).nullish(),
  publicationTypes: z.array(z.string()).nullish(),
  abstract: textField,
  citationCount: countField,
  isOpenAccess: z.boolean().nullish(),
  openAccessPdf: z.object({ url: textField, license: textField }).nullish(),
  url: textField,
});

function normalizeSemanticScholar(payload: unknown) {
  const parsed = semanticWork.safeParse(payload);
  if (!parsed.success) return null;
  const work = parsed.data;
  const doi = normalizeDoi(work.externalIds?.DOI);
  const pdfUrl = httpUrl(work.openAccessPdf?.url, true);
  const types = work.publicationTypes?.map(normalizeScholarType) ?? [];
  return result("semanticscholar", work.paperId, {
    doi,
    title: work.title,
    authors: authors(work.authors, (item) => normalizeScholarAuthor(item.name ?? "")),
    year: work.year ?? null,
    publication: text(work.journal?.name) ?? text(work.venue),
    type: types.find((type) => type === "review") ?? types.find((type) => type !== null) ?? null,
    abstract: text(work.abstract),
    citedByCount: work.citationCount ?? null,
    isOpenAccess: work.isOpenAccess === true || Boolean(pdfUrl),
    pdfUrl,
    pdfReuseLicense: pdfUrl ? text(work.openAccessPdf?.license) : null,
    landingUrl: doiLandingUrl(doi) ?? httpUrl(work.url),
  });
}

// The Atom adapter supplies decoded entry text and attributes. Feed parsing
// belongs to that adapter; the shared normalizer only reads one entry.
const arxivEntry = z.object({
  id: titleField,
  title: titleField,
  published: textField,
  summary: textField,
  doi: textField,
  authors: z.array(z.object({ name: textField })).nullish(),
  links: z.array(z.object({ href: titleField, rel: textField, title: textField, type: textField })).nullish(),
});

const arxivWorkId = /^(?:\d{4}\.\d{4,5}|[a-z][a-z.-]+\/\d{7})(?:v\d+)?$/i;

function arxivLink(value: string, kind: "abs" | "pdf") {
  const href = httpUrl(value);
  if (!href) return null;
  const url = new URL(href);
  if (!["arxiv.org", "www.arxiv.org", "export.arxiv.org"].includes(url.hostname) || url.port ||
    !url.pathname.startsWith("/" + kind + "/")) return null;

  const pathId = url.pathname.slice(kind.length + 2);
  const id = kind === "pdf" ? pathId.replace(/\.pdf$/i, "") : pathId;
  if (!arxivWorkId.test(id)) return null;
  return { id, url: "https://arxiv.org/" + kind + "/" + id };
}

function normalizeArxiv(payload: unknown) {
  const parsed = arxivEntry.safeParse(payload);
  if (!parsed.success) return null;
  const entry = parsed.data;
  const landing = arxivLink(entry.id, "abs");
  if (!landing) return null;
  const externalId = landing.id.replace(/v\d+$/i, "");
  const pdf = entry.links?.find((link) => link.rel === "related" &&
    (link.title === "pdf" || link.type === "application/pdf"));
  const linkedPdf = pdf ? arxivLink(pdf.href, "pdf") : null;
  const pdfUrl = linkedPdf?.id.replace(/v\d+$/i, "") === externalId ? linkedPdf.url : null;
  const year = entry.published?.match(/^(\d{4})-\d{2}-\d{2}(?:T|$)/)?.[1];
  return result("arxiv", externalId, {
    doi: normalizeDoi(entry.doi) ?? normalizeDoi(entry.links?.find((link) =>
      link.rel === "related" && link.title === "doi")?.href),
    title: text(entry.title) ?? entry.title,
    authors: authors(entry.authors, (item) => normalizeScholarAuthor(item.name ?? "")),
    year: yearSchema.safeParse(Number(year)).data ?? null,
    publication: "arXiv",
    type: "preprint",
    abstract: text(entry.summary),
    citedByCount: null,
    isOpenAccess: true,
    pdfUrl,
    landingUrl: landing.url,
  });
}

const normalizers = {
  openalex: normalizeOpenAlex,
  crossref: normalizeCrossref,
  semanticscholar: normalizeSemanticScholar,
  arxiv: normalizeArxiv,
};

/** Invalid records are isolated and logged without including upstream content. */
export function normalizeScholarResult(provider: ScholarProvider, payload: unknown): ScholarResult | null {
  const normalized = normalizers[provider](payload);
  if (!normalized) log.warn("dropped malformed provider record", { provider });
  return normalized;
}
