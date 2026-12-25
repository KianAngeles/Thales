import { beforeEach, expect, it, vi } from "vitest";
import { discoverScholarWorks, findScholarIdentifier, searchScholarSchema } from "@/src/features/research/server/scholar/discovery";

const provider = vi.hoisted(() => ({
  openAlexSearch: vi.fn(), openAlexMeaning: vi.fn(), openAlexDoi: vi.fn(), crossrefSearch: vi.fn(), crossrefDoi: vi.fn(),
  arxivSearch: vi.fn(), arxivWork: vi.fn(), semantic: vi.fn(),
}));
vi.mock("@/src/features/research/server/scholar/openalex", () => ({
  searchOpenAlex: provider.openAlexSearch, searchOpenAlexByMeaning: provider.openAlexMeaning, lookupOpenAlexDoi: provider.openAlexDoi,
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
const question = "Does social media use affect how well college students sleep?";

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
  expect(await discoverScholarWorks(query, "Education")).toMatchObject({ unavailable: false, results: [] });
});

it("does not fill an empty OpenAlex answer from Crossref", async () => {
  provider.openAlexSearch.mockResolvedValueOnce({ results: [], nextCursor: null });
  expect(await discoverScholarWorks(query, "Education")).toMatchObject({ unavailable: false, results: [], failed: [] });
  expect(provider.crossrefSearch).not.toHaveBeenCalled();
});

it("asks Crossref when every OpenAlex search fails, without naming keywords", async () => {
  provider.openAlexMeaning.mockRejectedValueOnce(new Error("refused"));
  provider.openAlexSearch.mockRejectedValueOnce(new Error("unreachable"));
  provider.crossrefSearch.mockResolvedValueOnce({ results: [{ provider: "crossref" }], nextOffset: null });
  const response = await discoverScholarWorks({ ...query, query: question }, "Education");
  expect(provider.openAlexMeaning).toHaveBeenCalledOnce();
  expect(response).toMatchObject({ unavailable: false, failed: ["openalex"], providers: ["crossref"] });
  expect(response.searchedFor).toBeUndefined();
});

it("passes on the keywords it searched for and continues with them", async () => {
  provider.openAlexMeaning.mockRejectedValueOnce(new Error("refused"));
  provider.openAlexSearch.mockResolvedValue({ results: Array(5).fill({ provider: "openalex" }), nextCursor: "c1" });
  const keywords = "social media college students sleep";
  const first = await discoverScholarWorks({ ...query, query: question }, "Education", { limit: 10 });
  expect(first.searchedFor).toBe(keywords);
  expect(first.pages).toEqual([{ provider: "openalex", limit: 10, cursor: "c1", keywords }]);
  const second = await discoverScholarWorks({ ...query, query: question, pages: first.pages }, "Education");
  expect(provider.openAlexSearch).toHaveBeenLastCalledWith(expect.objectContaining({ query: keywords, cursor: "c1", limit: 10 }));
  expect(second.searchedFor).toBeUndefined();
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

it("keeps the keywords of an OpenAlex page", () => {
  const page = { provider: "openalex", limit: 10, cursor: "c1", keywords: "social media sleep" };
  expect(searchScholarSchema.parse({ ...query, pages: [page] }).pages).toEqual([page]);
});

it("still accepts an OpenAlex page stored without keywords", () => {
  const page = { provider: "openalex", limit: 10, cursor: "c1" };
  expect(searchScholarSchema.parse({ ...query, pages: [page] }).pages).toStrictEqual([page]);
});

it("rejects page keywords over 300 characters", () => {
  const accepts = (length: number) => searchScholarSchema.safeParse({
    ...query, pages: [{ provider: "openalex", limit: 10, cursor: "c1", keywords: "a".repeat(length) }],
  }).success;
  expect([accepts(300), accepts(301)]).toEqual([true, false]);
});

it("keeps a refused meaning page for a retry while the arXiv page goes through", async () => {
  provider.openAlexMeaning.mockRejectedValueOnce(new Error("refused"));
  provider.arxivSearch.mockResolvedValueOnce({ results: [{ provider: "arxiv" }], nextOffset: null });
  const meaning = { provider: "openalex", limit: 20, cursor: "meaning:20" } as const;
  const response = await discoverScholarWorks(
    { ...query, query: question, pages: [meaning, { provider: "arxiv", limit: 5, offset: 5 }] }, "Computer science",
  );
  expect(response.results).toEqual([{ provider: "arxiv" }]);
  expect(response.pages).toEqual([meaning]);
  expect(response.failed).toEqual(["openalex"]);
  expect(provider.openAlexSearch).not.toHaveBeenCalled();
  expect(provider.crossrefSearch).not.toHaveBeenCalled();
});
