import "server-only";

import { z } from "zod";
import { scholarSearchLengths, type ScholarProvider, type ScholarResult } from "@/src/features/research/domain/scholar";
import { lookupOpenAlexDoi } from "./openalex";
import { searchOpenAlexText } from "./openalex-text";
import { lookupCrossrefDoi, searchCrossref } from "./crossref";
import { lookupArxiv, normalizeArxivId, searchArxiv } from "./arxiv";
import { enrichScholarResults } from "./semantic-scholar";
import { normalizeDoi } from "./normalize";

const activeProvider = z.enum(["openalex", "crossref", "arxiv"]);
const pageLimit = z.number().int().min(1).max(25);
const pagination = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("openalex"), limit: pageLimit, cursor: z.string().min(1).max(4096),
    // Missing on pages stored before keyword searches, which continue with the typed query.
    keywords: z.string().min(3).max(300).optional(),
  }),
  z.object({ provider: z.enum(["crossref", "arxiv"]), limit: pageLimit, offset: z.number().int().min(1).max(30_000) }),
]);

const year = z.number().int().min(1).max(9999);
export const searchScholarSchema = z.object({
  projectId: z.string().trim().min(1).max(80).optional(),
  query: z.string().trim().min(scholarSearchLengths.query.min).max(scholarSearchLengths.query.max).transform((value) => value.replace(/\s+/g, " ")),
  provider: z.union([activeProvider, z.literal("auto")]).default("auto"),
  fromYear: year.optional(),
  toYear: year.optional(),
  openAccessOnly: z.boolean().optional(),
  type: z.enum(["article", "review", "preprint", "chapter"]).optional(),
  pages: z.array(pagination).max(2).optional(),
}).refine(({ fromYear, toYear }) => fromYear === undefined || toYear === undefined || fromYear <= toYear, {
  message: "Enter a year range in chronological order.",
}).refine(({ pages, provider }) => !pages || (
  pages.reduce((sum, page) => sum + page.limit, 0) <= 25 &&
  new Set(pages.map((page) => page.provider)).size === pages.length &&
  pages.every((page) => page.provider !== "crossref" || page.offset <= 10_000) &&
  (provider === "auto" || pages.every((page) => page.provider === provider))
), { message: "The continuation does not match this search." });

type Search = z.infer<typeof searchScholarSchema>;
type NextPage = z.infer<typeof pagination>;
type ActiveProvider = z.infer<typeof activeProvider>;
type Page = { results: ScholarResult[]; next: NextPage | null; searchedFor?: string };

async function searchProvider(
  search: Search,
  provider: ActiveProvider,
  limit: number,
  page?: NextPage,
): Promise<Page> {
  if (provider === "openalex") {
    return searchOpenAlexText(search, limit, page?.provider === "openalex" ? page : undefined);
  }

  const offset = page && page.provider !== "openalex" ? page.offset : 0;
  const run = provider === "arxiv" ? searchArxiv : searchCrossref;
  const result = await run({ ...search, offset, limit });
  const offsetLimit = provider === "crossref" ? 10_000 : 30_000;
  return {
    results: result.results,
    next: result.nextOffset !== null && result.nextOffset <= offsetLimit ? { provider, limit, offset: result.nextOffset } : null,
  };
}

function includesPreprints(field: string | null, input: Pick<Search, "type">) {
  if (input.type === "preprint") return true;
  if (input.type) return false;
  return /\b(?:comput(?:er|ing|ational)|physics|mathematics|maths?|statistics|quantitative|machine learning|artificial intelligence|electrical engineering)\b/i.test(field ?? "");
}

export async function discoverScholarWorks(search: Search, field: string | null, options: { limit?: number } = {}) {
  const failed: ScholarProvider[] = [];
  const answered: ActiveProvider[] = [];
  const retryPages: NextPage[] = [];
  async function attempt(provider: ActiveProvider, limit: number, next?: NextPage) {
    try {
      const page = await searchProvider(search, provider, limit, next);
      answered.push(provider);
      return page;
    } catch {
      failed.push(provider);
      if (next) retryPages.push(next);
      return null;
    }
  }

  let pages: Array<Page | null>;
  if (search.pages?.length) {
    pages = await Promise.all(search.pages.map((page) =>
      attempt(page.provider, page.limit, page)));
  } else if (search.provider !== "auto") {
    pages = [await attempt(search.provider, options.limit ?? 25)];
  } else {
    const includeArxiv = includesPreprints(field, search);
    const total = options.limit ?? 25;
    const preprintLimit = includeArxiv ? Math.max(1, Math.round(total / 5)) : 0;
    const limit = total - preprintLimit;
    const [primary, preprints] = await Promise.all([
      (async () => {
        const openAlex = await attempt("openalex", limit);
        // Crossref covers an outage. An empty answer stays empty rather than off topic.
        if (openAlex || search.openAccessOnly || search.type === "review") return openAlex;
        return attempt("crossref", limit);
      })(),
      includeArxiv ? attempt("arxiv", preprintLimit) : null,
    ]);
    pages = [primary, preprints];
  }

  const results = pages.flatMap((page) => page?.results ?? []).slice(0, 25);
  const enriched = search.provider === "arxiv" ? results : await enrichScholarResults(results);
  return {
    results: enriched,
    providers: [...new Set(enriched.map((item) => item.provider))],
    unavailable: answered.length === 0,
    failed,
    pages: [...pages.flatMap((page) => page?.next ? [page.next] : []), ...retryPages],
    searchedFor: pages.find((page) => page?.searchedFor)?.searchedFor,
  };
}

export async function findScholarIdentifier(input: string): Promise<
  { kind: "found"; result: ScholarResult } | { kind: "missing"; identifier: string } |
  { kind: "unavailable" } | { kind: "invalid" }
> {
  const doi = normalizeDoi(input);
  const arxiv = normalizeArxivId(input);
  const identifier = doi ?? arxiv;
  if (!identifier) return { kind: "invalid" };

  const lookups = doi ? [lookupCrossrefDoi, lookupOpenAlexDoi] : [lookupArxiv];
  let hadFailure = false;
  for (const lookup of lookups) {
    try {
      const result = await lookup(identifier);
      if (result) return { kind: "found", result };
    } catch {
      hadFailure = true;
    }
  }
  return hadFailure ? { kind: "unavailable" } : { kind: "missing", identifier };
}
