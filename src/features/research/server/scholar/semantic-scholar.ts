import "server-only";

import { z } from "zod";
import type { ScholarResult } from "@/src/features/research/domain/scholar";
import { env } from "@/src/lib/config/env";
import { readScholarCache, writeScholarCache } from "./cache";
import { normalizeScholarResult } from "./normalize";
import { createProviderRequest } from "./provider-http";

const request = createProviderRequest(1, 1_000);
const record = z.record(z.string(), z.json());
const batch = z.array(record.nullable());
const fields = "paperId,title,externalIds,authors,year,venue,abstract,citationCount,isOpenAccess,openAccessPdf,url,publicationTypes";

export async function enrichScholarResults(results: ScholarResult[]): Promise<ScholarResult[]> {
  const dois = [...new Set(results.flatMap((item) =>
    item.doi && (!item.abstract || !item.pdfUrl || item.citedByCount === null) ? [item.doi] : []))];
  if (!dois.length) return results;

  const enrichment = new Map<string, ScholarResult>();
  const ids = await Promise.all(dois.map(async (doi) => {
    const identity = { kind: "work", provider: "semanticscholar", normalizedInput: doi } as const;
    const cached = await readScholarCache(identity);
    const result = cached === null ? null : normalizeScholarResult("semanticscholar", cached);
    if (result?.doi !== doi) return doi;
    enrichment.set(doi, result);
    return null;
  }));
  const missing = ids.filter((id) => id !== null);
  if (missing.length) {
    const url = new URL("https://api.semanticscholar.org/graph/v1/paper/batch");
    url.searchParams.set("fields", fields);
    try {
      const raw = await request(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(env.semanticScholarApiKey ? { "x-api-key": env.semanticScholarApiKey } : {}),
        },
        body: JSON.stringify({ ids: missing.map((doi) => "DOI:" + doi) }),
      });
      const parsed = batch.safeParse(raw);
      if (parsed.success && parsed.data.length === missing.length) {
        const enriched = parsed.data.flatMap((item) => {
          if (!item) return [];
          const result = normalizeScholarResult("semanticscholar", item);
          return result?.doi && missing.includes(result.doi) ? [{ result, item }] : [];
        });
        for (const { result } of enriched) if (result.doi) enrichment.set(result.doi, result);
        if (enriched.length === parsed.data.filter(Boolean).length) {
          await Promise.all(enriched.map(({ result, item }) => writeScholarCache({
            kind: "work", provider: "semanticscholar", normalizedInput: result.doi!,
          }, item)));
        }
      }
    } catch {
      // Optional enrichment never prevents a search result from being returned.
    }
  }
  return results.map((result) => {
    const extra = result.doi ? enrichment.get(result.doi) : undefined;
    return extra ? {
      ...result,
      abstract: result.abstract ?? extra.abstract,
      citedByCount: result.citedByCount ?? extra.citedByCount,
      isOpenAccess: result.isOpenAccess || extra.isOpenAccess,
      pdfUrl: result.pdfUrl ?? extra.pdfUrl,
      pdfReuseLicense: (result.pdfUrl ? result.pdfReuseLicense : extra.pdfReuseLicense) ?? null,
    } : result;
  });
}
