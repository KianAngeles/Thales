import "server-only";

import { z } from "zod";
import { env } from "@/src/lib/config/env";
import { readScholarCache, writeScholarCache } from "./cache";
import { normalizeDoi, normalizeScholarResult } from "./normalize";
import { loadOffsetPage, SCHOLAR_PAGE_SIZE, type OffsetSearch } from "./offset-page";
import { createProviderRequest, ScholarProviderError } from "./provider-http";

const request = createProviderRequest(3, 340);
const origin = "https://api.crossref.org";
const envelope = z.object({ message: z.json() });
const list = z.object({ "total-results": z.number(), items: z.array(z.json()) });
const work = z.record(z.string(), z.json());
const fields = ["DOI", "title", "author", "published", "published-print", "published-online",
  "issued", "container-title", "type", "abstract", "is-referenced-by-count", "URL", "publisher", "volume", "issue", "page"].join(",");

export async function searchCrossref(input: OffsetSearch) {
  // Crossref cannot reliably select open copies or distinguish literature reviews.
  if (input.openAccessOnly || input.type === "review") return { results: [], nextOffset: null };
  const url = new URL("/works", origin);
  url.searchParams.set("query.bibliographic", input.query);
  url.searchParams.set("rows", String(input.limit ?? SCHOLAR_PAGE_SIZE));
  url.searchParams.set("offset", String(input.offset));
  // Crossref does not expose subtype through select, but posted-content
  // records need that field to distinguish preprints from working papers.
  if (input.type !== "preprint") url.searchParams.set("select", fields);
  const filters: string[] = [];
  if (input.fromYear !== undefined) filters.push("from-pub-date:" + String(input.fromYear).padStart(4, "0") + "-01-01");
  if (input.toYear !== undefined) filters.push("until-pub-date:" + String(input.toYear).padStart(4, "0") + "-12-31");
  if (input.type) filters.push("type:" + ({
    article: "journal-article", chapter: "book-chapter", preprint: "posted-content",
  }[input.type]));
  if (filters.length) url.searchParams.set("filter", filters.join(","));

  const page = await loadOffsetPage("crossref", url.searchParams.toString(), input.offset, async () => {
    if (env.scholarContactEmail) url.searchParams.set("mailto", env.scholarContactEmail);
    const response = envelope.safeParse(await request(url));
    const message = list.safeParse(response.data?.message);
    return message.success ? { total: message.data["total-results"], items: message.data.items } : null;
  });
  return input.type === "preprint" ? { ...page, results: page.results.filter((item) => item.type === "preprint") } : page;
}

export async function lookupCrossrefDoi(input: string) {
  const doi = normalizeDoi(input);
  if (!doi) return null;
  const identity = { kind: "work", provider: "crossref", normalizedInput: doi } as const;
  const cached = await readScholarCache(identity);
  if (cached !== null) {
    const normalized = normalizeScholarResult("crossref", cached);
    if (normalized) return normalized;
  }
  const url = new URL("/works/" + encodeURIComponent(doi), origin);
  if (env.scholarContactEmail) url.searchParams.set("mailto", env.scholarContactEmail);
  const raw = await request(url, { allowMissing: true });
  if (raw === undefined) return null;
  const response = envelope.safeParse(raw);
  const parsed = work.safeParse(response.data?.message);
  if (!parsed.success) throw new ScholarProviderError("invalid-response");
  const result = normalizeScholarResult("crossref", parsed.data);
  if (!result) throw new ScholarProviderError("invalid-response");
  await writeScholarCache(identity, parsed.data);
  return result;
}
