import "server-only";

import { z } from "zod";
import type { ScholarResult } from "@/src/features/research/domain/scholar";
import { env } from "@/src/lib/config/env";
import { readScholarCache, writeScholarCache } from "./cache";
import { normalizeDoi, normalizeScholarResult } from "./normalize";

const OPENALEX_ORIGIN = "https://api.openalex.org";
const PAGE_SIZE = 25;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_CONCURRENT_REQUESTS = 4;
const WORK_FIELDS = [
  "id", "ids", "doi", "title", "authorships", "publication_year", "type",
  "abstract_inverted_index", "cited_by_count", "open_access",
  "primary_location", "best_oa_location", "locations",
].join(",");

let inFlight = 0;
let backoffUntil = 0;

const year = z.number().int().min(1).max(9999);
const cursor = z.string().min(1).max(4096);
const searchInput = z.object({
  query: z.string().transform((query) => query.trim().replace(/\s+/g, " ")).pipe(z.string().min(3)),
  fromYear: year.optional(),
  toYear: year.optional(),
  openAccessOnly: z.boolean().optional(),
  type: z.enum(["article", "review", "preprint", "chapter"]).optional(),
  cursor: cursor.nullish(),
  limit: z.number().int().min(1).max(PAGE_SIZE).optional(),
}).refine(({ fromYear, toYear }) => fromYear === undefined || toYear === undefined || fromYear <= toYear, {
  path: ["toYear"],
  message: "The end year must be on or after the start year.",
});

const workRecord = z.record(z.string(), z.json());
const resultPage = z.object({
  meta: z.object({ next_cursor: cursor.nullable() }),
  results: z.array(z.json()).max(PAGE_SIZE),
});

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

async function requestOpenAlex(url: URL, allowNotFound = false): Promise<unknown> {
  const { scholarContactEmail, openAlexApiKey } = env;
  if (!scholarContactEmail) throw new OpenAlexError("configuration");
  if (Date.now() < backoffUntil) throw new OpenAlexError("backoff");
  if (inFlight >= MAX_CONCURRENT_REQUESTS) throw new OpenAlexError("busy");

  if (openAlexApiKey) url.searchParams.set("api_key", openAlexApiKey);
  inFlight++;
  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Thales Scholar Search (mailto:" + scholarContactEmail + ")",
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      if (response.status === 429 || response.status === 503) {
        const now = Date.now();
        backoffUntil = Math.max(backoffUntil, now + retryDelay(response.headers.get("retry-after"), response.status, now));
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
    inFlight--;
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

export async function searchOpenAlex(input: z.input<typeof searchInput>): Promise<{
  results: ScholarResult[];
  nextCursor: string | null;
}> {
  const search = searchInput.parse(input);
  const pageCursor = search.cursor ?? "*";
  const hasApiKey = Boolean(env.openAlexApiKey);
  if (pageCursor !== "*" && !hasApiKey) throw new OpenAlexError("pagination-unavailable");

  const url = new URL("/works", OPENALEX_ORIGIN);
  url.searchParams.set("search.title_abstract_keywords", search.query);
  url.searchParams.set("per_page", String(search.limit ?? PAGE_SIZE));
  url.searchParams.set("cursor", pageCursor);
  url.searchParams.set("select", WORK_FIELDS);

  const filters: string[] = [];
  if (search.fromYear !== undefined) filters.push("from_publication_date:" + String(search.fromYear).padStart(4, "0") + "-01-01");
  if (search.toYear !== undefined) filters.push("to_publication_date:" + String(search.toYear).padStart(4, "0") + "-12-31");
  if (search.openAccessOnly) filters.push("is_oa:true");
  if (search.type) filters.push("type:" + (search.type === "chapter" ? "book-chapter" : search.type));
  if (filters.length) url.searchParams.set("filter", filters.join(","));

  const lookup = {
    kind: "search",
    provider: "openalex",
    normalizedInput: JSON.stringify([hasApiKey, url.searchParams.toString()]),
  } as const;

  let page = decodePage(await readScholarCache(lookup));
  if (!page || page.results.length !== page.payload.results.length) {
    page = decodePage(await requestOpenAlex(url));
    if (!page) throw new OpenAlexError("invalid-response");
    if (page.results.length === page.payload.results.length) await writeScholarCache(lookup, page.payload);
  }

  const next = page.payload.meta.next_cursor;
  return {
    results: page.results,
    nextCursor: hasApiKey && page.payload.results.length && next !== "*" && next !== pageCursor ? next : null,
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
  const raw = await requestOpenAlex(url, true);
  if (raw === undefined) return null;
  const parsed = workRecord.safeParse(raw);
  if (!parsed.success) throw new OpenAlexError("invalid-response");
  const result = normalizeScholarResult("openalex", parsed.data);
  if (!result) throw new OpenAlexError("invalid-response");

  await writeScholarCache(lookup, parsed.data);
  return result;
}
