import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import records from "./fixtures/research/scholar-records.json";

const mocks = vi.hoisted(() => ({
  read: vi.fn(), write: vi.fn(), fetch: vi.fn<typeof fetch>(), claim: vi.fn(), release: vi.fn(),
  env: { scholarContactEmail: "research@example.org", semanticScholarApiKey: "fixture-test-key" },
}));
vi.mock("@/src/lib/config/env", () => ({ env: mocks.env }));
vi.mock("@/src/lib/db/client", () => ({ prisma: { $queryRaw: mocks.claim, $executeRaw: mocks.release } }));
vi.mock("@/src/features/research/server/scholar/cache", () => ({
  readScholarCache: mocks.read, writeScholarCache: mocks.write,
}));

const atom = readFileSync("test/fixtures/research/arxiv-atom.xml", "utf8");

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  mocks.read.mockResolvedValue(null);
  mocks.claim.mockResolvedValue([{ id: "fixture" }]);
  mocks.release.mockResolvedValue(1);
  vi.stubGlobal("fetch", mocks.fetch);
});

afterEach(() => vi.unstubAllGlobals());

it("normalizes a Crossref search and keeps the contact address out of its cache key", async () => {
  const { searchCrossref } = await import("@/src/features/research/server/scholar/crossref");
  mocks.fetch.mockResolvedValueOnce(Response.json({ message: { "total-results": 46, items: [records.crossref.record] } }));
  const response = await searchCrossref({
    query: "open access", openAccessOnly: false, fromYear: 2017, toYear: 2020, type: "article", offset: 25,
  });
  const url = new URL(String(mocks.fetch.mock.calls[0][0]));
  expect(url.origin + url.pathname).toBe("https://api.crossref.org/works");
  expect(url.searchParams.get("query.bibliographic")).toBe("open access");
  expect(url.searchParams.get("filter")).toBe("from-pub-date:2017-01-01,until-pub-date:2020-12-31,type:journal-article");
  expect(url.searchParams.get("mailto")).toBe("research@example.org");
  expect(response.results[0].doi).toBe("10.7717/peerj.4375");
  expect(response.nextOffset).toBe(26);
  expect(mocks.write.mock.calls[0][0].normalizedInput).not.toContain("example.org");
});

it("maps Crossref lookup misses and caches a successful canonical DOI lookup", async () => {
  const { lookupCrossrefDoi } = await import("@/src/features/research/server/scholar/crossref");
  mocks.fetch.mockResolvedValueOnce(Response.json({ message: records.crossref.record }));
  const result = await lookupCrossrefDoi("https://doi.org/10.7717/PeerJ.4375");
  expect(result?.key).toBe("crossref:10.7717/peerj.4375");
  expect(new URL(String(mocks.fetch.mock.calls[0][0])).pathname).toBe("/works/10.7717%2Fpeerj.4375");
  expect(mocks.write).toHaveBeenCalledWith({
    kind: "work", provider: "crossref", normalizedInput: "10.7717/peerj.4375",
  }, records.crossref.record);
});

it("parses a namespaced arXiv feed, rejects XML declarations that can introduce entities, and takes a global lease", async () => {
  const { parseArxivFeed, searchArxiv } = await import("@/src/features/research/server/scholar/arxiv");
  expect(parseArxivFeed(atom).items[0]).toMatchObject({ summary: "Example summary with math & punctuation." });
  expect(() => parseArxivFeed("<!DOCTYPE x [<!ENTITY a 'expansion'>]><x>&a;</x>")).toThrow();
  mocks.fetch.mockResolvedValueOnce(new Response(atom));
  const result = await searchArxiv({ query: 'electron "scattering"', offset: 0 });
  expect(result.results[0]).toMatchObject({ provider: "arxiv", externalId: "hep-ex/0307015" });
  expect(result.nextOffset).toBeNull();
  expect(mocks.claim).toHaveBeenCalledOnce();
  expect(mocks.release).toHaveBeenCalledOnce();
  expect(mocks.write).toHaveBeenCalledOnce();
  const url = new URL(String(mocks.fetch.mock.calls[0][0]));
  expect(url.searchParams.get("search_query")).toBe('all:"electron \\"scattering\\""');
});

const ricePhrase = 'all:"machine" AND all:"learning" AND all:"predict" AND all:"rice" AND all:"crop"';
const riceQuestion = "How can machine learning be used to predict rice crop yield?";

it.each([
  ["a whole question", riceQuestion, undefined, ricePhrase],
  ["a whole question with a start year", riceQuestion, 2020,
    ricePhrase + " AND submittedDate:[202001010000 TO 999912312359]"],
  ["steered text", '"study habits" AND recall in teens', undefined, 'all:"\\"study habits\\" AND recall in teens"'],
])("sends arXiv the right search for %s", async (_name, query, fromYear, expected) => {
  const { searchArxiv } = await import("@/src/features/research/server/scholar/arxiv");
  mocks.fetch.mockResolvedValueOnce(new Response(atom));
  await searchArxiv({ query, fromYear, offset: 0 });
  expect(new URL(String(mocks.fetch.mock.calls[0][0])).searchParams.get("search_query")).toBe(expected);
});

it("returns no new arXiv request when another instance holds its permit", async () => {
  const { searchArxiv } = await import("@/src/features/research/server/scholar/arxiv");
  mocks.claim.mockResolvedValueOnce([]);
  await expect(searchArxiv({ query: "electron", offset: 0 })).rejects.toMatchObject({ reason: "busy" });
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it("executes arXiv's cross-instance lease against the actual cache migration", async () => {
  const db = new PGlite();
  function statement(strings: TemplateStringsArray) {
    return strings.reduce((sql, part, index) => index === 0 ? part : sql + "$" + index + part, "");
  }
  try {
    await db.exec(readFileSync("prisma/migrations/20261122090000_add_scholar_cache/migration.sql", "utf8"));
    await db.exec("SET TIME ZONE 'America/Los_Angeles'");
    mocks.claim.mockImplementation(async (strings: TemplateStringsArray, ...params: unknown[]) =>
      (await db.query(statement(strings), params)).rows);
    mocks.release.mockImplementation(async (strings: TemplateStringsArray, ...params: unknown[]) =>
      (await db.query(statement(strings), params)).affectedRows);
    mocks.fetch.mockResolvedValueOnce(new Response(atom));
    const { searchArxiv } = await import("@/src/features/research/server/scholar/arxiv");
    expect((await searchArxiv({ query: "fixture", offset: 0 })).results).toHaveLength(1);
    const lease = await db.query<{ seconds: number; expiresAfterNow: boolean }>(
      'SELECT EXTRACT(EPOCH FROM ("expiresAt" - "createdAt"))::float AS seconds, ' +
      '"expiresAt" > timezone(\'UTC\', now()) AS "expiresAfterNow" FROM "ScholarCacheEntry"',
    );
    expect(lease.rows[0]).toEqual({ seconds: 3, expiresAfterNow: true });
    await expect(searchArxiv({ query: "another fixture", offset: 0 })).rejects.toMatchObject({ reason: "busy" });
    expect(mocks.fetch).toHaveBeenCalledOnce();
  } finally {
    await db.close();
  }
}, 15_000);

it("enriches by DOI without replacing registry metadata and treats provider failures as optional", async () => {
  const { normalizeScholarResult } = await import("@/src/features/research/server/scholar/normalize");
  const { enrichScholarResults } = await import("@/src/features/research/server/scholar/semantic-scholar");
  const original = normalizeScholarResult("crossref", records.crossref.record)!;
  const semantic = { ...records.semanticscholar.record, externalIds: { DOI: original.doi },
    openAccessPdf: { url: "https://example.org/open.pdf", license: "CC-BY" } };
  mocks.fetch.mockResolvedValueOnce(Response.json([semantic]));
  const enriched = await enrichScholarResults([original]);
  expect(enriched[0]).toMatchObject({
    provider: "crossref", title: original.title, authors: original.authors,
    abstract: semantic.abstract, pdfUrl: semantic.openAccessPdf.url, pdfReuseLicense: "CC-BY",
  });
  expect(mocks.fetch.mock.calls[0][1]).toMatchObject({
    method: "POST", body: JSON.stringify({ ids: ["DOI:" + original.doi] }),
    headers: { "x-api-key": "fixture-test-key" },
  });
  expect(mocks.write).toHaveBeenCalledOnce();
  // The same provider is now inside its spacing window. Optional enrichment
  // returns the original record rather than making the search fail.
  expect(await enrichScholarResults([original])).toEqual([original]);
});
