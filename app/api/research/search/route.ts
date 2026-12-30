import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireApiUser } from "@/src/server/guards/require-api-user";
import { checkRateLimit, rateLimits, retryAfterSeconds } from "@/src/server/guards/rate-limit";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { sweepExpiredScholarCache } from "@/src/features/research/server/scholar/cache";
import { findScholarIdentifier, searchScholarSchema } from "@/src/features/research/server/scholar/discovery";
import { existingScholarMatch, listScholarMatches } from "@/src/features/research/server/scholar/import-source";
import { searchScholarForProject } from "@/src/features/research/server/scholar/search-for-project";
import { issueScholarTicket } from "@/src/features/research/server/scholar/import-token";
import { canStoreScholarPdf } from "@/src/features/research/domain/scholar-pdf";
import { scholarSearchLengths, type ScholarResult } from "@/src/features/research/domain/scholar";

export const maxDuration = 300;

const doiSchema = z.object({
  intent: z.literal("identifier"),
  projectId: z.string().min(1).max(80).optional(),
  identifier: z.string().trim().min(scholarSearchLengths.identifier.min).max(scholarSearchLengths.identifier.max),
});

export async function POST(request: NextRequest) {
  const auth = await requireApiUser(request, { mode: "json" });
  if (!auth.ok) return auth.response;
  const json = (data: object, status = 200, headers: Record<string, string> = {}) =>
    auth.finalizeResponse(NextResponse.json(data, {
      status, headers: { "cache-control": "no-store, private", ...headers },
    }));

  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return json({ message: "Send a JSON search request." }, 415);
  }
  const raw: unknown = await request.json().catch(() => null);
  const identifier = doiSchema.safeParse(raw);
  const search = searchScholarSchema.safeParse(raw);
  const projectId = identifier.data?.projectId ?? search.data?.projectId;
  if (!identifier.success && !search.success) {
    return json({ message: search.error?.issues[0]?.message || "Enter a search or identifier." }, 400);
  }

  const userId = auth.appUser.id;
  const project = projectId ? await readOwnedProject(userId, projectId) : null;
  if (projectId && !project) return json({ message: "Project not found." }, 404);
  if (project?.archivedAt) return json({ message: "Restore this project before searching for sources." }, 409);
  const tooMany = (seconds: number | undefined) =>
    json({ message: "Too many searches. Try again shortly." }, 429, { "retry-after": String(seconds) });

  let results: ScholarResult[];
  let pages: unknown[] = [];
  let failed: string[] = [];
  let searchedFor: string | undefined;
  if (identifier.success) {
    const limit = await checkRateLimit(rateLimits.researchSearch, userId);
    if (!limit.ok) return tooMany(retryAfterSeconds(limit));
    const cleanup = sweepExpiredScholarCache();
    try {
      const match = await findScholarIdentifier(identifier.data.identifier);
      switch (match.kind) {
        case "invalid": return json({ message: "Enter a DOI, DOI link, or arXiv ID." }, 400);
        case "missing": return json({ missing: match.identifier, results: [], pages: [], failed: [] });
        case "unavailable": return json({ message: "The lookup service is unavailable. You can enter the source by hand." }, 503);
        case "found": results = [match.result]; break;
      }
    } finally {
      await cleanup;
    }
  } else if (search.success) {
    const { query, provider, fromYear, toYear, openAccessOnly, type, pages: continuation } = search.data;
    const response = await searchScholarForProject({
      userId, project: { id: project?.id ?? "", field: project?.field ?? null },
      query, provider, fromYear, toYear, openAccessOnly, type, pages: continuation, limit: 25,
    });
    if (!response.ok) {
      if (response.reason === "rate-limited") return tooMany(response.retryAfterSeconds);
      return json({ message: "The selected search services are unavailable. Try again or add a source by hand." }, 503);
    }
    results = response.results;
    pages = response.pages;
    failed = response.failed;
    searchedFor = response.searchedFor;
  } else {
    return json({ message: "Enter a valid search." }, 400);
  }

  const existing = project ? await listScholarMatches(userId, project.id) : [];
  const seen = new Map<string, string>();
  const uniqueResults = [...new Map(results.map((result) => [result.key, result])).values()];
  return json({
    pages, failed, searchedFor,
    results: uniqueResults.map((result) => {
      const match = existingScholarMatch(result, existing);
      const identity = result.doi ?? result.key;
      const duplicateOf = seen.get(identity) ?? null;
      seen.set(identity, duplicateOf ?? result.key);
      return {
        key: result.key, title: result.title, authors: result.authors, doi: result.doi, year: result.year,
        publication: result.publication, type: result.type, citedByCount: result.citedByCount, provider: result.provider,
        hasAbstract: Boolean(result.abstract), pdfAvailable: Boolean(result.pdfUrl || result.pdfLinks?.length),
        canFetchPdf: canStoreScholarPdf(result),
        landingUrl: result.landingUrl,
        duplicateOf, match: match ? { kind: match.kind, id: match.source.id, title: match.source.title } : null,
        ticket: project ? issueScholarTicket(userId, project.id, result) : null,
      };
    }),
  });
}
