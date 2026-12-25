import "server-only";

import { checkRateLimit, rateLimits, retryAfterSeconds } from "@/src/server/guards/rate-limit";
import type { ScholarResult } from "@/src/features/research/domain/scholar";
import { sweepExpiredScholarCache } from "./cache";
import { discoverScholarWorks, searchScholarSchema } from "./discovery";

type Discovery = Awaited<ReturnType<typeof discoverScholarWorks>>;

export type ScholarProjectSearch =
  | { ok: true; results: ScholarResult[]; pages: Discovery["pages"]; failed: string[]; searchedFor?: string }
  | { ok: false; reason: "unavailable" | "rate-limited"; retryAfterSeconds?: number };

/**
 * The free-text paper search shared by /api/research/search and project chat.
 * Rate limits, sweeps the cache, searches and de-duplicates by key and DOI.
 * Callers validate input first (an invalid input throws) and handle tickets and "already in project".
 */
export async function searchScholarForProject(input: {
  userId: string;
  project: { id: string; field: string | null };
  query: string;
  fromYear?: number;
  toYear?: number;
  openAccessOnly?: boolean;
  provider?: "auto" | "openalex" | "crossref" | "arxiv";
  type?: "article" | "review" | "preprint" | "chapter";
  pages?: unknown[];
  limit?: number;
}): Promise<ScholarProjectSearch> {
  const search = searchScholarSchema.parse({
    projectId: input.project.id || undefined, query: input.query, provider: input.provider ?? "auto",
    fromYear: input.fromYear, toYear: input.toYear, openAccessOnly: input.openAccessOnly, type: input.type, pages: input.pages,
  });

  const limit = await checkRateLimit(rateLimits.researchSearch, input.userId);
  if (!limit.ok) return { ok: false, reason: "rate-limited", retryAfterSeconds: retryAfterSeconds(limit) };

  const cleanup = sweepExpiredScholarCache();
  try {
    const response = await discoverScholarWorks(search, input.project.field, { limit: input.limit ?? 10 });
    if (response.unavailable) return { ok: false, reason: "unavailable" };
    const byKey = [...new Map(response.results.map((result) => [result.key, result])).values()];
    const seenDois = new Set<string>();
    const results = byKey.filter((result) => {
      if (!result.doi) return true;
      const doi = result.doi.toLowerCase();
      if (seenDois.has(doi)) return false;
      seenDois.add(doi);
      return true;
    });
    return { ok: true, results, pages: response.pages, failed: response.failed, searchedFor: response.searchedFor };
  } finally {
    await cleanup;
  }
}
