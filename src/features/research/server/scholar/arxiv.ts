import "server-only";

import { randomUUID } from "node:crypto";
import { SaxesParser } from "saxes";
import { prisma } from "@/src/lib/db/client";
import { arxivKeywords } from "@/src/features/research/domain/search-keywords";
import { loadOffsetPage, SCHOLAR_PAGE_SIZE, type OffsetSearch } from "./offset-page";
import { createProviderRequest, ScholarProviderError } from "./provider-http";

const origin = "https://export.arxiv.org";
const request = createProviderRequest(1, 3_000);
const atom = "http://www.w3.org/2005/Atom";
const openSearch = "http://a9.com/-/spec/opensearch/1.1/";
const extension = "http://arxiv.org/schemas/atom";

type AtomEntry = {
  id?: string;
  title?: string;
  published?: string;
  summary?: string;
  doi?: string;
  authors: Array<{ name: string }>;
  links: Array<{ href: string; rel?: string; title?: string; type?: string }>;
};

export function parseArxivFeed(xml: string) {
  if (xml.length > 2_000_000) throw new ScholarProviderError("invalid-response");
  const parser = new SaxesParser({ xmlns: true });
  const stack: Array<{ local: string; uri: string; value: string }> = [];
  let isFeed = false;
  let total: number | undefined;
  let entry: AtomEntry | undefined;
  const items: AtomEntry[] = [];

  parser.on("doctype", () => { throw new ScholarProviderError("invalid-response"); });
  parser.on("opentag", (tag) => {
    const parent = stack.at(-1);
    stack.push({ local: tag.local, uri: tag.uri, value: "" });
    if (stack.length === 1) isFeed = tag.uri === atom && tag.local === "feed";
    if (!isFeed || tag.uri !== atom) return;
    if (stack.length === 2 && tag.local === "entry") entry = { authors: [], links: [] };
    if (stack.length === 3 && entry && parent?.local === "entry" && tag.local === "link") {
      const read = (name: string) => tag.attributes[name]?.value ?? "";
      const href = read("href");
      if (href) entry.links.push({ href, rel: read("rel"), title: read("title"), type: read("type") });
    }
  });
  const append = (value: string) => {
    const current = stack.at(-1);
    if (current && stack.length <= 5) current.value += value;
  };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => {
    const field = stack.pop();
    if (!isFeed || !field) return;
    const parent = stack.at(-1);
    const value = field.value.trim();
    if (stack.length === 1 && field.uri === openSearch && field.local === "totalResults" && /^\d+$/.test(value)) {
      total = Number(value);
    }
    if (!entry) return;
    if (stack.length === 2 && parent?.local === "entry") {
      const key = field.local;
      if (field.uri === atom && (key === "id" || key === "title" || key === "published" || key === "summary")) entry[key] = value;
      if (field.uri === extension && key === "doi") entry.doi = value;
    }
    if (stack.length === 3 && parent?.local === "author" && field.uri === atom && field.local === "name" && value) {
      entry.authors.push({ name: value });
    }
    if (stack.length === 1 && field.uri === atom && field.local === "entry") {
      items.push(entry);
      entry = undefined;
    }
  });
  try {
    parser.write(xml).close();
  } catch {
    throw new ScholarProviderError("invalid-response");
  }
  if (!isFeed || total === undefined || !Number.isSafeInteger(total) ||
    items.some((item) => item.id?.startsWith("http://arxiv.org/api/errors"))) {
    throw new ScholarProviderError("invalid-response");
  }
  return { total, items };
}

async function requestFeed(url: URL) {
  // arXiv applies its rate across the whole deployment, including separate
  // serverless instances. A short database lease serializes outbound calls.
  const nonce = randomUUID();
  const lease = await prisma.$queryRaw<Array<{ id: string }>>`
    INSERT INTO "ScholarCacheEntry" ("id","kind","provider","cacheKey","payload","expiresAt","createdAt")
    VALUES (${nonce}, 'lease', 'arxiv', 'api', jsonb_build_object('holder', ${nonce}::text), timezone('UTC', now()) + interval '15 seconds', timezone('UTC', now()))
    ON CONFLICT ("kind","provider","cacheKey") DO UPDATE SET
      "payload" = EXCLUDED."payload", "expiresAt" = EXCLUDED."expiresAt", "createdAt" = EXCLUDED."createdAt"
    WHERE "ScholarCacheEntry"."expiresAt" <= timezone('UTC', now())
    RETURNING "id"
  `;
  if (!lease.length) throw new ScholarProviderError("busy");
  let extraDelay = 0;
  try {
    const response = await request(url, { format: "text" });
    if (typeof response !== "string") throw new ScholarProviderError("invalid-response");
    return parseArxivFeed(response);
  } catch (error) {
    if (error instanceof ScholarProviderError && error.retryAt) {
      extraDelay = Math.max(0, error.retryAt - Date.now());
    }
    throw error;
  } finally {
    await prisma.$executeRaw`
      UPDATE "ScholarCacheEntry" SET "expiresAt" = GREATEST("createdAt" + interval '3 seconds', timezone('UTC', now()) + ${extraDelay} * interval '1 millisecond')
      WHERE "kind" = 'lease' AND "provider" = 'arxiv' AND "cacheKey" = 'api'
        AND "payload"->>'holder' = ${nonce}
    `.catch(() => undefined);
  }
}

function baseUrl(offset: number, limit: number) {
  const url = new URL("/api/query", origin);
  url.searchParams.set("start", String(offset));
  url.searchParams.set("max_results", String(limit));
  return url;
}

export async function searchArxiv(input: OffsetSearch) {
  if (input.type && input.type !== "preprint") return { results: [], nextOffset: null };
  const url = baseUrl(input.offset, input.limit ?? SCHOLAR_PAGE_SIZE);
  const phrase = (text: string) => 'all:"' + text.replace(/["\\]/g, "\\$&") + '"';
  const words = arxivKeywords(input.query);
  let term = words.length ? words.map(phrase).join(" AND ") : phrase(input.query);
  if (input.fromYear !== undefined || input.toYear !== undefined) {
    const from = String(input.fromYear ?? 1991).padStart(4, "0");
    const to = String(input.toYear ?? 9999).padStart(4, "0");
    term += " AND submittedDate:[" + from + "01010000 TO " + to + "12312359]";
  }
  url.searchParams.set("search_query", term);
  return loadOffsetPage("arxiv", url.searchParams.toString(), input.offset, () => requestFeed(url));
}

export function normalizeArxivId(value: string): string | null {
  const candidate = value.trim().replace(/^(?:arxiv:|https?:\/\/(?:www\.)?arxiv\.org\/abs\/)/i, "");
  return /^(?:\d{4}\.\d{4,5}|[a-z][a-z.-]+\/\d{7})(?:v\d+)?$/i.test(candidate) ? candidate : null;
}

export async function lookupArxiv(input: string) {
  const id = normalizeArxivId(input);
  if (!id) return null;
  const url = baseUrl(0, 1);
  url.searchParams.set("id_list", id);
  const page = await loadOffsetPage("arxiv", id.toLowerCase(), 0, () => requestFeed(url), "work");
  return page.results[0] ?? null;
}
