import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import searchPage from "./fixtures/research/openalex-search.json";
import records from "./fixtures/research/scholar-records.json";

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  fetch: vi.fn<typeof fetch>(),
  env: {
    scholarContactEmail: "research@example.org" as string | undefined,
    openAlexApiKey: "test-api-key" as string | undefined,
  },
}));

vi.mock("@/src/lib/config/env", () => ({ env: mocks.env }));
vi.mock("@/src/features/research/server/scholar/cache", () => ({
  readScholarCache: mocks.read,
  writeScholarCache: mocks.write,
}));

let adapter: typeof import("@/src/features/research/server/scholar/openalex");

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.read.mockResolvedValue(null);
  mocks.env.scholarContactEmail = "research@example.org";
  mocks.env.openAlexApiKey = "test-api-key";
  adapter = await import("@/src/features/research/server/scholar/openalex");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mockPage(payload: object = searchPage) {
  mocks.fetch.mockResolvedValueOnce(Response.json(payload));
}

describe("OpenAlex adapter", () => {
  it("queries title, abstract and keywords with scoped filters and returns the opaque cursor", async () => {
    mockPage();
    const page = await adapter.searchOpenAlex({
      query: '  "study   habits" AND recall  ', fromYear: 2015, toYear: 2024,
      openAccessOnly: true, type: "chapter",
    });
    expect(page.results[0]).toMatchObject({ key: "openalex:W2072202420", title: "Motivation and study habits" });
    expect(page.nextCursor).toBe(searchPage.meta.next_cursor);

    const [target, request] = mocks.fetch.mock.calls[0];
    const url = new URL(String(target));
    expect(url.origin + url.pathname).toBe("https://api.openalex.org/works");
    expect(url.searchParams.get("search.title_abstract_keywords")).toBe('"study habits" AND recall');
    expect(url.searchParams.has("search")).toBe(false);
    expect(url.searchParams.get("filter")).toBe("from_publication_date:2015-01-01,to_publication_date:2024-12-31,is_oa:true,type:book-chapter");
    expect(url.searchParams.get("per_page")).toBe("25");
    expect(url.searchParams.get("cursor")).toBe("*");
    expect(url.searchParams.get("select")?.split(",")).toContain("abstract_inverted_index");
    expect(url.searchParams.get("api_key")).toBe("test-api-key");
    expect(url.searchParams.has("mailto")).toBe(false);
    expect(request).toMatchObject({
      headers: { "User-Agent": "Thales Scholar Search (mailto:research@example.org)" },
      cache: "no-store",
      redirect: "error",
      signal: expect.any(AbortSignal),
    });
    const [lookup, cachedPage] = mocks.write.mock.calls[0];
    expect(lookup).toMatchObject({ kind: "search", provider: "openalex" });
    expect(lookup.normalizedInput).not.toContain("test-api-key");
    expect(lookup.normalizedInput).not.toContain("research@example.org");
    expect(cachedPage.meta).toEqual({ next_cursor: searchPage.meta.next_cursor });
  });

  it("preserves opaque cursor characters and does not return a repeated cursor", async () => {
    const cursor = "YW+/==";
    mockPage({ ...searchPage, meta: { next_cursor: cursor } });
    const page = await adapter.searchOpenAlex({ query: "study habits", cursor });
    expect(new URL(String(mocks.fetch.mock.calls[0][0])).searchParams.get("cursor")).toBe(cursor);
    expect(page.nextCursor).toBeNull();
  });

  it("allows keyless first pages and stops before making an unsupported next-page request", async () => {
    mocks.env.openAlexApiKey = undefined;
    mockPage();
    await expect(adapter.searchOpenAlex({ query: "study habits" })).resolves.toMatchObject({ nextCursor: null });
    await expect(adapter.searchOpenAlex({ query: "study habits", cursor: "published-cursor" })).rejects.toMatchObject({
      reason: "pagination-unavailable",
    });
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(new URL(String(mocks.fetch.mock.calls[0][0])).searchParams.has("api_key")).toBe(false);
  });

  it("uses a fresh cached page for equivalent input without contacting the provider", async () => {
    mocks.read.mockResolvedValue(searchPage);
    await adapter.searchOpenAlex({ query: "  study   habits ", openAccessOnly: false });
    await adapter.searchOpenAlex({ query: "study habits", cursor: "*" });
    expect(mocks.read.mock.calls[0]).toEqual(mocks.read.mock.calls[1]);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("ignores malformed cached pages and returns valid rows from a partial provider page without caching", async () => {
    mocks.read.mockResolvedValue({ results: [] });
    mockPage({ ...searchPage, results: [...searchPage.results, { id: "invalid", title: "Bad record" }] });
    const page = await adapter.searchOpenAlex({ query: "study habits" });
    expect(page.results).toHaveLength(1);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("rejects an invalid network page while caching an actual empty result", async () => {
    mockPage({ results: [] });
    await expect(adapter.searchOpenAlex({ query: "study habits" })).rejects.toMatchObject({
      reason: "invalid-response",
    });
    expect(mocks.write).not.toHaveBeenCalled();

    mockPage({ meta: { next_cursor: null }, results: [] });
    await expect(adapter.searchOpenAlex({ query: "study habits" })).resolves.toEqual({
      nextCursor: null, results: [],
    });
    expect(mocks.write).toHaveBeenCalledOnce();
  });

  it("validates the minimum query size and year ordering before making a request", async () => {
    await expect(adapter.searchOpenAlex({ query: "  hi " })).rejects.toThrow();
    await expect(adapter.searchOpenAlex({ query: "study habits", fromYear: 2025, toYear: 2022 })).rejects.toThrow();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("skips the provider when no monitored contact address is configured", async () => {
    mocks.env.scholarContactEmail = undefined;
    await expect(adapter.searchOpenAlex({ query: "study habits" })).rejects.toMatchObject({
      reason: "configuration",
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([429, 503])("backs off on HTTP %s without retrying or writing a cache entry", async (status) => {
    let now = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    mocks.fetch.mockResolvedValueOnce(new Response(null, { status, headers: { "Retry-After": "3" } }));
    const search = { query: "study habits" };

    await expect(adapter.searchOpenAlex(search)).rejects.toMatchObject({ reason: "unavailable", status });
    now += 2999;
    await expect(adapter.searchOpenAlex(search)).rejects.toMatchObject({ reason: "backoff" });
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.write).not.toHaveBeenCalled();

    now += 1;
    mockPage();
    await expect(adapter.searchOpenAlex(search)).resolves.toMatchObject({ nextCursor: searchPage.meta.next_cursor });
  });

  it("bounds concurrent upstream requests and releases slots when they settle", async () => {
    const pending: Array<(response: Response) => void> = [];
    mocks.fetch.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    const input = { query: "study habits" };
    const searches = Array.from({ length: 4 }, () => adapter.searchOpenAlex(input));

    await vi.waitFor(() => expect(pending).toHaveLength(4));
    await expect(adapter.searchOpenAlex(input)).rejects.toMatchObject({ reason: "busy" });
    expect(mocks.fetch).toHaveBeenCalledTimes(4);

    for (const resolve of pending) resolve(Response.json(searchPage));
    await Promise.all(searches);
    mockPage();
    await expect(adapter.searchOpenAlex(input)).resolves.toBeDefined();
  });

  it("hides request data from errors and makes the next request after a network failure", async () => {
    mocks.fetch.mockRejectedValueOnce(new Error("https://api.openalex.org/works?api_key=test-api-key"));
    const search = { query: "study habits" };
    await expect(adapter.searchOpenAlex(search)).rejects.toThrow(/^OpenAlex unavailable$/);
    mockPage();
    await expect(adapter.searchOpenAlex(search)).resolves.toBeDefined();
  });

  it("looks up a DOI by its encoded canonical value and caches the actual work", async () => {
    const work = records.openalex.record;
    mockPage(work);
    const result = await adapter.lookupOpenAlexDoi(" https://doi.org/10.7717/PeerJ.4375 ");
    expect(result?.externalId).toBe("W2741809807");
    expect(new URL(String(mocks.fetch.mock.calls[0][0])).pathname).toBe("/works/doi:10.7717%2Fpeerj.4375");
    expect(mocks.write).toHaveBeenCalledWith({
      kind: "work", provider: "openalex", normalizedInput: "10.7717/peerj.4375",
    }, work);
    mocks.read.mockResolvedValue(work);
    await expect(adapter.lookupOpenAlexDoi("10.7717/peerj.4375")).resolves.toEqual(result);
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it("keeps DOI misses, invalid records and invalid input out of the cache", async () => {
    mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(adapter.lookupOpenAlexDoi("10.1234/missing")).resolves.toBeNull();
    await expect(adapter.lookupOpenAlexDoi("not a DOI")).resolves.toBeNull();
    mockPage({ id: "W123" });
    await expect(adapter.lookupOpenAlexDoi("10.1234/malformed")).rejects.toMatchObject({ reason: "invalid-response" });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.write).not.toHaveBeenCalled();
  });
});
