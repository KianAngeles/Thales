import { beforeEach, expect, it, vi } from "vitest";
import { discoverScholarWorks, findScholarIdentifier, searchScholarSchema } from "@/src/features/research/server/scholar/discovery";

const provider = vi.hoisted(() => ({
  openAlexSearch: vi.fn(), openAlexDoi: vi.fn(), crossrefSearch: vi.fn(), crossrefDoi: vi.fn(),
  arxivSearch: vi.fn(), arxivWork: vi.fn(), semantic: vi.fn(),
}));
vi.mock("@/src/features/research/server/scholar/openalex", () => ({
  searchOpenAlex: provider.openAlexSearch, lookupOpenAlexDoi: provider.openAlexDoi,
}));
vi.mock("@/src/features/research/server/scholar/crossref", () => ({
  searchCrossref: provider.crossrefSearch, lookupCrossrefDoi: provider.crossrefDoi,
}));
vi.mock("@/src/features/research/server/scholar/arxiv", () => ({
  searchArxiv: provider.arxivSearch, lookupArxiv: provider.arxivWork, normalizeArxivId: () => null,
}));
vi.mock("@/src/features/research/server/scholar/semantic-scholar", () => ({ enrichScholarResults: provider.semantic }));

beforeEach(() => {
  vi.resetAllMocks();
  provider.semantic.mockImplementation(async (data) => data);
});

const query = { projectId: "paper", query: "approximation methods", provider: "auto" } as const;

it("labels the fallback and combines preprints without losing the provider page sizes", async () => {
  provider.openAlexSearch.mockRejectedValueOnce(new Error("regional outage"));
  provider.crossrefSearch.mockResolvedValueOnce({ results: [{ provider: "crossref" }], nextOffset: 20 });
  provider.arxivSearch.mockResolvedValueOnce({ results: [{ provider: "arxiv" }], nextOffset: 5 });
  const response = await discoverScholarWorks(query, "Computer science");
  expect(response.failed).toEqual(["openalex"]);
  expect(response.providers).toEqual(["crossref", "arxiv"]);
  expect(response.pages).toEqual([
    { provider: "crossref", offset: 20, limit: 20 },
    { provider: "arxiv", offset: 5, limit: 5 },
  ]);
  provider.crossrefSearch.mockResolvedValueOnce({ results: [], nextOffset: null });
  provider.arxivSearch.mockResolvedValueOnce({ results: [], nextOffset: null });
  await discoverScholarWorks({ ...query, pages: response.pages }, "Computer science");
  expect(provider.openAlexSearch).toHaveBeenCalledOnce();
  expect(provider.crossrefSearch).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 20, limit: 20 }));
  expect(provider.arxivSearch).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 5, limit: 5 }));
});

it("distinguishes an unreachable provider from an empty page and respects supported filters", async () => {
  provider.openAlexSearch.mockRejectedValueOnce(new Error("unreachable"));
  expect(await discoverScholarWorks({ ...query, openAccessOnly: true }, "Education")).toMatchObject({
    unavailable: true, failed: ["openalex"],
  });
  expect(provider.crossrefSearch).not.toHaveBeenCalled();
  expect(provider.arxivSearch).not.toHaveBeenCalled();
  provider.openAlexSearch.mockResolvedValueOnce({ results: [], nextCursor: null });
  provider.crossrefSearch.mockResolvedValueOnce({ results: [], nextOffset: null });
  expect(await discoverScholarWorks(query, "Education")).toMatchObject({ unavailable: false, results: [] });
});

it("resolves DOI registration through Crossref first and falls back to OpenAlex", async () => {
  provider.crossrefDoi.mockResolvedValueOnce(null);
  provider.openAlexDoi.mockResolvedValueOnce({ key: "openalex:W1" });
  expect(await findScholarIdentifier("https://doi.org/10.1234/ABC")).toMatchObject({
    kind: "found", result: { key: "openalex:W1" },
  });
  expect(provider.crossrefDoi).toHaveBeenCalledWith("10.1234/abc");
  expect(provider.openAlexDoi).toHaveBeenCalledWith("10.1234/abc");
});

it("rejects continuations that would exceed the page cap or switch the explicit provider", () => {
  expect(searchScholarSchema.safeParse({ ...query, pages: [
    { provider: "openalex", limit: 25, cursor: "a" },
    { provider: "arxiv", limit: 25, offset: 25 },
  ] }).success).toBe(false);
  expect(searchScholarSchema.safeParse({ ...query, provider: "crossref", pages: [
    { provider: "arxiv", limit: 25, offset: 25 },
  ] }).success).toBe(false);
});
