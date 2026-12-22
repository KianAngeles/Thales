import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import searchPage from "./fixtures/research/openalex-search.json";
import records from "./fixtures/research/scholar-records.json";
import semantic from "./fixtures/research/openalex-semantic.json";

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

  it("searches by meaning with one 50-result call and serves pages from it", async () => {
    mockPage({ meta: { count: 30 }, results: Array.from({ length: 30 }, (_, i) => ({ ...semantic.results[0], id: "https://openalex.org/W" + (i + 1) })) });
    const first = await adapter.searchOpenAlexByMeaning({ query: "Does sleep affect grades?", limit: 20 });
    expect(first.results).toHaveLength(20);
    expect(first.nextOffset).toBe(20);
    const url = new URL(String(mocks.fetch.mock.calls[0][0]));
    expect(url.searchParams.get("search.semantic")).toBe("Does sleep affect grades?");
    expect(url.searchParams.get("per_page")).toBe("50");
    expect(url.searchParams.has("cursor")).toBe(false);
    expect(url.searchParams.has("search.title_abstract_keywords")).toBe(false);
    const [lookup, payload] = mocks.write.mock.calls[0];
    expect(lookup.normalizedInput).not.toContain("test-api-key");
    mocks.read.mockResolvedValue(payload);
    const second = await adapter.searchOpenAlexByMeaning({ query: "Does sleep affect grades?", offset: 20, limit: 20 });
    expect(second.results.map((row) => row.externalId)).toEqual(Array.from({ length: 10 }, (_, i) => "W" + (21 + i)));
    expect(second.nextOffset).toBeNull();
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it("filters a meaning search by a closed year range", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 11, 22));
    mockPage(semantic); mockPage(semantic); mockPage(semantic);
    await adapter.searchOpenAlexByMeaning({ query: "sleep and grades in teens", fromYear: 2021, toYear: 2024, openAccessOnly: true, type: "chapter" });
    await adapter.searchOpenAlexByMeaning({ query: "sleep and grades in teens", fromYear: 2021 });
    await adapter.searchOpenAlexByMeaning({ query: "sleep and grades in teens", toYear: 2010 });
    const filters = mocks.fetch.mock.calls.map(([url]) => new URL(String(url)).searchParams.get("filter"));
    expect(filters).toEqual(["publication_year:2021-2024,is_oa:true,type:book-chapter", "publication_year:2021-2027", "publication_year:1000-2010"]);
  });

  it("caches the readable rows when one row is malformed, so paging stays stable", async () => {
    mockPage({ meta: {}, results: [semantic.results[0], { id: "invalid", title: "Bad" }] });
    await adapter.searchOpenAlexByMeaning({ query: "sleep and grades in teens" });
    expect(mocks.write.mock.calls[0][1].results).toHaveLength(1);
  });

  it("rejects a meaning answer with no readable row while caching an actual empty one", async () => {
    const search = { query: "sleep and grades in teens" };
    mockPage({ results: [{ id: "invalid", title: "Bad" }] });
    await expect(adapter.searchOpenAlexByMeaning(search)).rejects.toMatchObject({ reason: "invalid-response" });
    expect(mocks.write).not.toHaveBeenCalled();

    mockPage({ results: [] });
    await expect(adapter.searchOpenAlexByMeaning(search)).resolves.toEqual({ results: [], nextOffset: null });
    expect(mocks.write).toHaveBeenCalledOnce();
  });

  it("returns nothing past the end and repeats the call for a keyless later page", async () => {
    mocks.env.openAlexApiKey = undefined;
    mockPage(semantic); mockPage(semantic);
    const search = { query: "sleep and grades in teens", limit: 1 };
    await expect(adapter.searchOpenAlexByMeaning({ ...search, offset: 1 })).resolves.toMatchObject({
      results: [{ externalId: expect.any(String) }], nextOffset: null,
    });
    await expect(adapter.searchOpenAlexByMeaning({ ...search, offset: 9 })).resolves.toEqual({ results: [], nextOffset: null });
    const [first, second] = mocks.fetch.mock.calls.map(([url]) => String(url));
    expect(second).toBe(first);
    expect(first).not.toContain("api_key");
  });

  it("validates a meaning search before making a request", async () => {
    const query = "study habits";
    await expect(adapter.searchOpenAlexByMeaning({ query: "  hi " })).rejects.toThrow(z.ZodError);
    await expect(adapter.searchOpenAlexByMeaning({ query, fromYear: 2025, toYear: 2022 })).rejects.toThrow(z.ZodError);
    await expect(adapter.searchOpenAlexByMeaning({ query, offset: -1 })).rejects.toThrow(z.ZodError);
    await expect(adapter.searchOpenAlexByMeaning({ query, limit: 26 })).rejects.toThrow(z.ZodError);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("keeps a refused meaning search away from normal searches", async () => {
    let now = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "35" } }));
    const ask = () => adapter.searchOpenAlexByMeaning({ query: "Does sleep affect grades?" });
    await expect(ask()).rejects.toMatchObject({ reason: "unavailable", status: 429 });
    await expect(ask()).rejects.toMatchObject({ reason: "backoff" });
    mockPage();
    await expect(adapter.searchOpenAlex({ query: "study habits" })).resolves.toBeDefined();
    now += 35_000;
    mockPage(semantic);
    await expect(ask()).resolves.toBeDefined();
  });

  it("keeps a refused normal search away from meaning searches", async () => {
    mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 429 }));
    await expect(adapter.searchOpenAlex({ query: "study habits" })).rejects.toMatchObject({ status: 429 });
    mockPage(semantic);
    await expect(adapter.searchOpenAlexByMeaning({ query: "study habits" })).resolves.toBeDefined();
  });

  it("allows two meaning searches at once without taking normal search slots", async () => {
    const pending: Array<(response: Response) => void> = [];
    mocks.fetch.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    const ask = () => adapter.searchOpenAlexByMeaning({ query: "study habits" });
    const meaning = [ask(), ask()];
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    await expect(ask()).rejects.toMatchObject({ reason: "busy" });

    const normal = adapter.searchOpenAlex({ query: "study habits" });
    await vi.waitFor(() => expect(pending).toHaveLength(3));
    pending[2](Response.json(searchPage));
    await expect(normal).resolves.toBeDefined();

    pending[0](Response.json(semantic));
    pending[1](Response.json(semantic));
    await Promise.all(meaning);
  });

  it("still looks up a DOI after a meaning search is refused", async () => {
    mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "35" } }));
    await expect(adapter.searchOpenAlexByMeaning({ query: "study habits" })).rejects.toMatchObject({ status: 429 });
    mockPage(records.openalex.record);
    await expect(adapter.lookupOpenAlexDoi("10.7717/peerj.4375")).resolves.toMatchObject({ externalId: "W2741809807" });
  });

  it("gives a meaning search a shorter timeout than a normal one", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    mockPage(semantic); mockPage();
    await adapter.searchOpenAlexByMeaning({ query: "study habits" });
    await adapter.searchOpenAlex({ query: "study habits" });
    expect(timeout.mock.calls).toEqual([[5_000], [8_000]]);
  });
});
