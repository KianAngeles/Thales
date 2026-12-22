import "server-only";

import { z } from "zod";
import type { ScholarResult } from "@/src/features/research/domain/scholar";
import { env } from "@/src/lib/config/env";
import { readScholarCache, writeScholarCache } from "./cache";
import { normalizeDoi, normalizeScholarResult } from "./normalize";

const OPENALEX_ORIGIN = "https://api.openalex.org";
const PAGE_SIZE = 25;
const MEANING_SIZE = 50;
const WORK_FIELDS = [
  "id", "ids", "doi", "title", "authorships", "publication_year", "type",
  "abstract_inverted_index", "cited_by_count", "open_access",
  "primary_location", "best_oa_location", "locations",
].join(",");

// Meaning search is slower and more tightly limited, so its refusals must not stop normal searches.
const main = { inFlight: 0, backoffUntil: 0, max: 4, timeoutMs: 8_000 };
const meaning = { inFlight: 0, backoffUntil: 0, max: 2, timeoutMs: 5_000 };

const year = z.number().int().min(1).max(9999);
const cursor = z.string().min(1).max(4096);
const searchFields = {
  query: z.string().transform((query) => query.trim().replace(/\s+/g, " ")).pipe(z.string().min(3)),
  fromYear: year.optional(),
  toYear: year.optional(),
  openAccessOnly: z.boolean().optional(),
  type: z.enum(["article", "review", "preprint", "chapter"]).optional(),
  limit: z.number().int().min(1).max(PAGE_SIZE).optional(),
};
const inYearOrder = ({ fromYear, toYear }: { fromYear?: number; toYear?: number }) =>
  fromYear === undefined || toYear === undefined || fromYear <= toYear;
const yearOrderError = { path: ["toYear"], message: "The end year must be on or after the start year." };
const searchInput = z.object({ ...searchFields, cursor: cursor.nullish() }).refine(inYearOrder, yearOrderError);
const meaningInput = z.object({ ...searchFields, offset: z.number().int().min(0).optional() }).refine(inYearOrder, yearOrderError);

const workRecord = z.record(z.string(), z.json());
const resultPage = z.object({
  meta: z.object({ next_cursor: cursor.nullable() }),
  results: z.array(z.json()).max(PAGE_SIZE),
});
const meaningPage = z.object({ results: z.array(z.json()).max(MEANING_SIZE) });

export class OpenAlexError extends Error {
  constructor(
    readonly reason: "configuration" | "pagination-unavailable" | "busy" | "backoff" | "unavailable" | "invalid-response",
    readonly status?: number,
  ) {
    super("OpenAlex " + reason);
    this.name = "OpenAlexError";
  }
}

function retryDelay(header: string | null, status: number, now: number) {
  const seconds = header !== null && /^\d+$/.test(header) ? Number(header) : null;
  const delay = seconds === null ? Date.parse(header ?? "") - now : seconds * 1000;
  if (Number.isFinite(delay)) return Math.max(1000, delay);
  return status === 429 ? 60_000 : 5_000;
}

async function requestOpenAlex(url: URL, lane: typeof main, allowNotFound = false): Promise<unknown> {
  const { scholarContactEmail, openAlexApiKey } = env;
  if (!scholarContactEmail) throw new OpenAlexError("configuration");
  if (Date.now() < lane.backoffUntil) throw new OpenAlexError("backoff");
  if (lane.inFlight >= lane.max) throw new OpenAlexError("busy");

  if (openAlexApiKey) url.searchParams.set("api_key", openAlexApiKey);
  lane.inFlight++;
  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Thales Scholar Search (mailto:" + scholarContactEmail + ")",
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(lane.timeoutMs),
    });

    if (!response.ok) {
      if (response.status === 429 || response.status === 503) {
        const now = Date.now();
        lane.backoffUntil = Math.max(lane.backoffUntil, now + retryDelay(response.headers.get("retry-after"), response.status, now));
      }
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 404 && allowNotFound) return undefined;
      throw new OpenAlexError("unavailable", response.status);
    }

    try {
      return await response.json();
    } catch {
      throw new OpenAlexError("invalid-response");
    }
  } catch (error) {
    if (error instanceof OpenAlexError) throw error;
    // A raw fetch error can contain the request URL and its API key.
    throw new OpenAlexError("unavailable");
  } finally {
    lane.inFlight--;
  }
}

function decodePage(raw: unknown) {
  const page = resultPage.safeParse(raw);
  if (!page.success) return null;
  return {
    payload: page.data,
    results: page.data.results
      .map((item) => normalizeScholarResult("openalex", item))
      .filter((result) => result !== null),
  };
}

const paddedYear = (value: number) => String(value).padStart(4, "0");

// Parameter order is part of the cache key, so a cursor keeps its place before select.
function worksUrl(searchParam: string, query: string, perPage: number, pageCursor?: string) {
  const url = new URL("/works", OPENALEX_ORIGIN);
  url.searchParams.set(searchParam, query);
  url.searchParams.set("per_page", String(perPage));
  if (pageCursor) url.searchParams.set("cursor", pageCursor);
  url.searchParams.set("select", WORK_FIELDS);
  return url;
}

function setFilters(url: URL, years: string[], search: Pick<z.output<typeof searchInput>, "openAccessOnly" | "type">) {
  const filters = [...years];
  if (search.openAccessOnly) filters.push("is_oa:true");
  if (search.type) filters.push("type:" + (search.type === "chapter" ? "book-chapter" : search.type));
  if (filters.length) url.searchParams.set("filter", filters.join(","));
}

export async function searchOpenAlex(input: z.input<typeof searchInput>): Promise<{
  results: ScholarResult[];
  nextCursor: string | null;
}> {
  const search = searchInput.parse(input);
  const pageCursor = search.cursor ?? "*";
  const hasApiKey = Boolean(env.openAlexApiKey);
  if (pageCursor !== "*" && !hasApiKey) throw new OpenAlexError("pagination-unavailable");

  const url = worksUrl("search.title_abstract_keywords", search.query, search.limit ?? PAGE_SIZE, pageCursor);

  const years: string[] = [];
  if (search.fromYear !== undefined) years.push("from_publication_date:" + paddedYear(search.fromYear) + "-01-01");
  if (search.toYear !== undefined) years.push("to_publication_date:" + paddedYear(search.toYear) + "-12-31");
  setFilters(url, years, search);

  const lookup = {
    kind: "search",
    provider: "openalex",
    normalizedInput: JSON.stringify([hasApiKey, url.searchParams.toString()]),
  } as const;

  let page = decodePage(await readScholarCache(lookup));
  if (!page || page.results.length !== page.payload.results.length) {
    page = decodePage(await requestOpenAlex(url, main));
    if (!page) throw new OpenAlexError("invalid-response");
    if (page.results.length === page.payload.results.length) await writeScholarCache(lookup, page.payload);
  }

  const next = page.payload.meta.next_cursor;
  return {
    results: page.results,
    nextCursor: hasApiKey && page.payload.results.length && next !== "*" && next !== pageCursor ? next : null,
  };
}

/** Keeps each raw row beside its result, so only readable rows are cached and paged. */
function decodeMeaningPage(raw: unknown) {
  const page = meaningPage.safeParse(raw);
  if (!page.success) return null;
  const rows = page.data.results.flatMap((item) => {
    const result = normalizeScholarResult("openalex", item);
    return result ? [{ item, result }] : [];
  });
  return { rows, received: page.data.results.length };
}

/** Meaning search answers in one batch of 50, so later pages are cut from the cached answer. */
export async function searchOpenAlexByMeaning(input: z.input<typeof meaningInput>): Promise<{
  results: ScholarResult[];
  nextOffset: number | null;
}> {
  const search = meaningInput.parse(input);
  const url = worksUrl("search.semantic", search.query, MEANING_SIZE);
  const { fromYear, toYear } = search;
  // This search takes only a closed year range, so a missing end is filled in.
  const years = fromYear === undefined && toYear === undefined ? [] : [
    "publication_year:" + paddedYear(fromYear ?? 1000) + "-" + paddedYear(toYear ?? new Date(Date.now()).getUTCFullYear() + 1),
  ];
  setFilters(url, years, search);

  // Taken before the request adds the API key to the URL.
  const lookup = {
    kind: "search",
    provider: "openalex",
    normalizedInput: JSON.stringify(["meaning", url.searchParams.toString()]),
  } as const;

  let page = decodeMeaningPage(await readScholarCache(lookup));
  if (!page || page.rows.length !== page.received) {
    page = decodeMeaningPage(await requestOpenAlex(url, meaning));
    if (!page || (page.received && !page.rows.length)) throw new OpenAlexError("invalid-response");
    await writeScholarCache(lookup, { results: page.rows.map(({ item }) => item) });
  }

  const offset = search.offset ?? 0;
  const end = offset + (search.limit ?? PAGE_SIZE);
  return {
    results: page.rows.slice(offset, end).map(({ result }) => result),
    nextOffset: end < page.rows.length ? end : null,
  };
}

/** Lookup by DOI when Crossref has no match. Returns null for a provider 404. */
export async function lookupOpenAlexDoi(value: string): Promise<ScholarResult | null> {
  const doi = normalizeDoi(value);
  if (!doi) return null;

  const lookup = { kind: "work", provider: "openalex", normalizedInput: doi } as const;
  const cached = await readScholarCache(lookup);
  if (cached !== null) {
    const result = normalizeScholarResult("openalex", cached);
    if (result) return result;
  }

  const url = new URL("/works/doi:" + encodeURIComponent(doi), OPENALEX_ORIGIN);
  url.searchParams.set("select", WORK_FIELDS);
  const raw = await requestOpenAlex(url, main, true);
  if (raw === undefined) return null;
  const parsed = workRecord.safeParse(raw);
  if (!parsed.success) throw new OpenAlexError("invalid-response");
  const result = normalizeScholarResult("openalex", parsed.data);
  if (!result) throw new OpenAlexError("invalid-response");

  await writeScholarCache(lookup, parsed.data);
  return result;
}
