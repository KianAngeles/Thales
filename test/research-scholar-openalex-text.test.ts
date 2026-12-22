import { beforeEach, expect, it, vi } from "vitest";
import { searchOpenAlexText } from "@/src/features/research/server/scholar/openalex-text";
import type { ScholarResult } from "@/src/features/research/domain/scholar";

const mocks = vi.hoisted(() => ({ keyword: vi.fn(), meaning: vi.fn() }));
vi.mock("@/src/features/research/server/scholar/openalex", () => ({
  searchOpenAlex: mocks.keyword, searchOpenAlexByMeaning: mocks.meaning,
}));

beforeEach(() => vi.resetAllMocks());

const question = "Does social media use affect how well college students sleep?";
const title = "Sleep quality and academic performance in college students";
const allTitleWords = "Sleep quality academic performance college students";

const rows = (count: number, prefix = "p") => Array.from({ length: count }, (_, index) => ({
  key: `openalex:${prefix}${index}`, provider: "openalex", title: `Paper ${prefix} ${index}`,
}) as ScholarResult);
const titled = { ...rows(1)[0], key: "openalex:W99", title } as ScholarResult;
const keys = (results: ScholarResult[]) => results.map(({ key }) => key);
const keywordQueries = () => mocks.keyword.mock.calls.map(([input]) => input.query);

/** The meaning search over a fixed list, paged the way the real one is. */
const meaningOver = (all: ScholarResult[]) => mocks.meaning.mockImplementation(async ({ offset = 0, limit = 25 }) => ({
  results: all.slice(offset, offset + limit), nextOffset: offset + limit < all.length ? offset + limit : null,
}));

it("sends a question by meaning, exactly as typed, with no extra search", async () => {
  mocks.meaning.mockResolvedValue({ results: rows(20), nextOffset: 20 });
  const page = await searchOpenAlexText({ query: question, fromYear: 2020 }, 20);
  expect(mocks.meaning).toHaveBeenCalledWith(expect.objectContaining({ query: question, fromYear: 2020, offset: 0, limit: 20 }));
  expect(mocks.keyword).not.toHaveBeenCalled();
  expect(page.next).toEqual({ provider: "openalex", limit: 20, cursor: "meaning:20" });
  expect(page.searchedFor).toBeUndefined();
});

it("uses keywords when the meaning search is refused, and continues with the same keywords", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  mocks.keyword.mockResolvedValue({ results: rows(20), nextCursor: "c1" });
  const page = await searchOpenAlexText({ query: question }, 20);
  expect(page.searchedFor).toBe("social media college students sleep");
  expect(page.next).toEqual({ provider: "openalex", limit: 20, cursor: "c1", keywords: "social media college students sleep" });
  await searchOpenAlexText({ query: question }, 5, { ...page.next!, limit: 5 });
  expect(mocks.keyword).toHaveBeenLastCalledWith(expect.objectContaining({ query: "social media college students sleep", cursor: "c1", limit: 5 }));
  expect(mocks.meaning).toHaveBeenCalledOnce();
});

it("tries fewer words under 5 results and keeps what it has if a later try fails", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  mocks.keyword.mockResolvedValueOnce({ results: rows(2), nextCursor: null }).mockRejectedValueOnce(new Error("busy"));
  const page = await searchOpenAlexText({ query: question }, 20);
  expect(mocks.keyword.mock.calls.map(([input]) => input.query)).toEqual(["social media college students sleep", "social media sleep"]);
  expect(page.results).toHaveLength(2);
  expect(page.searchedFor).toBe("social media college students sleep");
});

it("puts a pasted title's own paper first, once, and loses no paper between pages", async () => {
  const exact = { ...rows(1)[0], key: "openalex:W99", title: "Attention is all you need." };
  mocks.keyword.mockResolvedValue({ results: [exact], nextCursor: null });
  const all = rows(50);
  mocks.meaning.mockImplementation(async ({ offset = 0, limit = 25 }) => ({
    results: all.slice(offset, offset + limit), nextOffset: offset + limit < 50 ? offset + limit : null,
  }));
  const first = await searchOpenAlexText({ query: "Attention Is All You Need" }, 20);
  expect(first.results).toHaveLength(20);
  expect(first.results[0].key).toBe("openalex:W99");
  expect(first.next?.cursor).toBe("meaning:19");
  const second = await searchOpenAlexText({ query: "Attention Is All You Need" }, 20, first.next!);
  expect(second.results[0].key).toBe(all[19].key);
});

it("shows the exact paper once and first when the meaning rows also hold it", async () => {
  const all = [...rows(7), titled, ...rows(42, "q")];
  mocks.keyword.mockResolvedValue({ results: [titled], nextCursor: null });
  meaningOver(all);
  const first = await searchOpenAlexText({ query: title }, 20);
  const second = await searchOpenAlexText({ query: title }, 20, first.next!);
  expect(keys(first.results)[0]).toBe(titled.key);
  expect(first.next?.cursor).toBe("meaning:20");
  const shown = keys([...first.results, ...second.results]);
  expect(shown).toHaveLength(40);
  expect(new Set(shown)).toEqual(new Set(keys(all.slice(0, 40))));
});

it("uses keywords when the meaning search finds nothing", async () => {
  mocks.meaning.mockResolvedValue({ results: [], nextOffset: null });
  mocks.keyword.mockResolvedValue({ results: rows(6), nextCursor: null });
  const page = await searchOpenAlexText({ query: question }, 20);
  expect(keywordQueries()).toEqual(["social media college students sleep"]);
  expect(page.results).toHaveLength(6);
  expect(page.searchedFor).toBe("social media college students sleep");
});

it("searches the text as typed when it has no topic words to fall back on", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  mocks.keyword.mockResolvedValue({ results: rows(6), nextCursor: "c1" });
  const page = await searchOpenAlexText({ query: "what is it about them" }, 20);
  expect(keywordQueries()).toEqual(["what is it about them"]);
  expect(page.results).toHaveLength(6);
  expect(page.searchedFor).toBeUndefined();
  expect(page.next).toStrictEqual({ provider: "openalex", limit: 20, cursor: "c1" });
});

it.each(["retrieval practice", "\"study habits\" AND recall in teens"])("keeps today's search for %s", async (query) => {
  mocks.keyword.mockResolvedValue({ results: rows(2), nextCursor: "c1" });
  const page = await searchOpenAlexText({ query }, 20);
  expect(keywordQueries()).toEqual([query]);
  expect(mocks.meaning).not.toHaveBeenCalled();
  expect(page.results).toHaveLength(2);
  expect(page.searchedFor).toBeUndefined();
  expect(page.next).toStrictEqual({ provider: "openalex", limit: 20, cursor: "c1" });
});

it("continues a page stored before keywords existed with the original query", async () => {
  mocks.keyword.mockResolvedValue({ results: rows(15), nextCursor: "newer" });
  const page = await searchOpenAlexText({ query: title }, 15, { provider: "openalex", limit: 15, cursor: "old" });
  expect(mocks.keyword).toHaveBeenCalledOnce();
  expect(mocks.keyword).toHaveBeenCalledWith(expect.objectContaining({ query: title, cursor: "old", limit: 15 }));
  expect(mocks.meaning).not.toHaveBeenCalled();
  expect(page.next).toStrictEqual({ provider: "openalex", limit: 15, cursor: "newer" });
});

it("never continues a meaning page with another search", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  await expect(searchOpenAlexText({ query: title }, 20, { provider: "openalex", limit: 20, cursor: "meaning:20" })).rejects.toThrow("refused");
  expect(mocks.keyword).not.toHaveBeenCalled();
});

it("fails when the meaning search and the first keyword search both fail", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  mocks.keyword.mockRejectedValue(new Error("busy"));
  await expect(searchOpenAlexText({ query: question }, 20)).rejects.toThrow("busy");
  expect(mocks.keyword).toHaveBeenCalledOnce();
});

it("answers with nothing when no keyword search finds a paper", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  mocks.keyword.mockResolvedValue({ results: [], nextCursor: null });
  const page = await searchOpenAlexText({ query: question }, 20);
  expect(keywordQueries()).toEqual(["social media college students sleep", "social media sleep"]);
  expect(page).toEqual({ results: [], next: null });
});

it("stops after three keyword searches and names the last one", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  mocks.keyword.mockResolvedValueOnce({ results: [], nextCursor: null })
    .mockResolvedValueOnce({ results: rows(1), nextCursor: null })
    .mockResolvedValueOnce({ results: rows(4), nextCursor: null });
  const page = await searchOpenAlexText({ query: "Does screen time harm memory, attention or mood in college students?" }, 20);
  expect(keywordQueries()).toEqual([
    "screen time harm memory attention mood college students", "screen time harm memory attention mood", "screen time harm memory",
  ]);
  expect(page.results).toHaveLength(4);
  expect(page.searchedFor).toBe("screen time harm memory");
});

it("quotes joined words in the search but not in the words it names", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  mocks.keyword.mockResolvedValue({ results: rows(20), nextCursor: "c1" });
  const page = await searchOpenAlexText({ query: "How does self-regulated learning shape course completion?" }, 20);
  expect(keywordQueries()).toEqual(["\"self-regulated\" learning shape course completion"]);
  expect(page.next?.keywords).toBe("\"self-regulated\" learning shape course completion");
  expect(page.searchedFor).toBe("self-regulated learning shape course completion");
});

it("checks a title with the search's own filters and ignores a failed check", async () => {
  mocks.keyword.mockRejectedValue(new Error("busy"));
  meaningOver(rows(50));
  const page = await searchOpenAlexText({ query: title, fromYear: 2020, openAccessOnly: true }, 20);
  expect(mocks.keyword).toHaveBeenCalledOnce();
  expect(mocks.keyword).toHaveBeenCalledWith(expect.objectContaining({ query: title, fromYear: 2020, openAccessOnly: true, limit: 20 }));
  expect(keys(page.results)).toEqual(keys(rows(20)));
  expect(page.next?.cursor).toBe("meaning:20");
});

it("keeps the paper a title match pushed off the last page", async () => {
  mocks.keyword.mockResolvedValue({ results: [titled], nextCursor: null });
  meaningOver(rows(20));
  const first = await searchOpenAlexText({ query: title }, 20);
  expect(keys(first.results)).toEqual([titled.key, ...keys(rows(19))]);
  expect(first.next).toEqual({ provider: "openalex", limit: 20, cursor: "meaning:19" });
  const second = await searchOpenAlexText({ query: title }, 20, first.next!);
  expect(keys(second.results)).toEqual(["openalex:p19"]);
  expect(second.next).toBeNull();
  expect(mocks.keyword).toHaveBeenCalledOnce();
});

it("puts a title match before keyword rows and leaves room for it", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  mocks.keyword.mockResolvedValueOnce({ results: [titled], nextCursor: null })
    .mockResolvedValueOnce({ results: rows(19), nextCursor: "c1" });
  const page = await searchOpenAlexText({ query: title }, 20);
  expect(mocks.keyword).toHaveBeenLastCalledWith(expect.objectContaining({ query: allTitleWords, limit: 19 }));
  expect(keys(page.results)).toEqual([titled.key, ...keys(rows(19))]);
  expect(page.next).toEqual({ provider: "openalex", limit: 20, cursor: "c1", keywords: allTitleWords });
  expect(page.searchedFor).toBe(allTitleWords);
});

it("stops widening when a keyword search returns 5 rows, one of them the title match", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  mocks.keyword.mockResolvedValueOnce({ results: [titled], nextCursor: null })
    .mockResolvedValueOnce({ results: [...rows(4), titled], nextCursor: null });
  const page = await searchOpenAlexText({ query: title }, 20);
  expect(mocks.keyword).toHaveBeenCalledTimes(2);
  expect(keys(page.results)).toEqual([titled.key, ...keys(rows(4))]);
});

it("asks for at least one keyword row beside a title match", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  mocks.keyword.mockResolvedValue({ results: [titled], nextCursor: null });
  const page = await searchOpenAlexText({ query: title }, 1);
  expect(mocks.keyword).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 1 }));
  expect(keys(page.results)).toEqual([titled.key]);
});

it("keeps a title match when every other search fails", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  mocks.keyword.mockResolvedValueOnce({ results: [titled], nextCursor: null }).mockRejectedValue(new Error("busy"));
  expect(await searchOpenAlexText({ query: title }, 20)).toEqual({ results: [titled], next: null });
});

it("keeps a title match when every other search finds nothing", async () => {
  mocks.meaning.mockResolvedValue({ results: [], nextOffset: null });
  mocks.keyword.mockResolvedValueOnce({ results: [titled], nextCursor: null }).mockResolvedValue({ results: [], nextCursor: null });
  expect(await searchOpenAlexText({ query: title }, 20)).toEqual({ results: [titled], next: null });
});

it("leaves the searched words off later pages", async () => {
  mocks.keyword.mockResolvedValue({ results: rows(5), nextCursor: null });
  const page = await searchOpenAlexText({ query: question }, 5, { provider: "openalex", limit: 5, cursor: "c1", keywords: "social media sleep" });
  expect(page.results).toHaveLength(5);
  expect(page.searchedFor).toBeUndefined();
});

it("shows a title match from the last row of page 1 once, and loses no paper", async () => {
  const all = [...rows(19), titled, ...rows(30, "q")];
  mocks.keyword.mockResolvedValue({ results: [titled], nextCursor: null });
  meaningOver(all);
  const first = await searchOpenAlexText({ query: title }, 20);
  expect(keys(first.results)).toEqual([titled.key, ...keys(rows(19))]);
  expect(first.next?.cursor).toBe("meaning:20");
  const second = await searchOpenAlexText({ query: title }, 20, first.next!);
  expect(keys(second.results)).toEqual(keys(all.slice(20, 40)));
});

it("puts a title match from a later row first and starts the next page at the first row not shown", async () => {
  const all = [...rows(30), titled, ...rows(19, "q")];
  mocks.keyword.mockResolvedValue({ results: [titled], nextCursor: null });
  meaningOver(all);
  const first = await searchOpenAlexText({ query: title }, 20);
  expect(keys(first.results)).toEqual([titled.key, ...keys(rows(19))]);
  expect(first.next?.cursor).toBe("meaning:19");
  const second = await searchOpenAlexText({ query: title }, 20, first.next!);
  expect(second.results[0].key).toBe(all[19].key);
});

it("loses no row when a meaning page is continued with a smaller limit", async () => {
  const all = rows(50);
  meaningOver(all);
  const first = await searchOpenAlexText({ query: question }, 20);
  const second = await searchOpenAlexText({ query: question }, 5, { ...first.next!, limit: 5 });
  expect(keys([...first.results, ...second.results])).toEqual(keys(all.slice(0, 25)));
  expect(second.next).toEqual({ provider: "openalex", limit: 5, cursor: "meaning:25" });
});

it.each([
  ["is refused", () => mocks.meaning.mockRejectedValue(new Error("refused"))],
  ["finds nothing", () => mocks.meaning.mockResolvedValue({ results: [], nextOffset: null })],
])("shows the title check's own list when the meaning search %s", async (_, arrange) => {
  arrange();
  mocks.keyword.mockResolvedValueOnce({ results: [...rows(7), titled, ...rows(12, "q")], nextCursor: "c1" });
  const page = await searchOpenAlexText({ query: title }, 20);
  expect(keys(page.results)).toEqual([titled.key, ...keys(rows(7)), ...keys(rows(12, "q"))]);
  expect(keywordQueries()).toEqual([title]);
  expect(page.searchedFor).toBeUndefined();
  expect(page.next).toStrictEqual({ provider: "openalex", limit: 20, cursor: "c1" });

  mocks.keyword.mockResolvedValueOnce({ results: rows(20, "r"), nextCursor: null });
  await searchOpenAlexText({ query: title }, 20, page.next!);
  expect(mocks.keyword).toHaveBeenLastCalledWith(expect.objectContaining({ query: title, cursor: "c1", limit: 20 }));
});

it("needs 5 papers from the title check to skip the keyword search", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  mocks.keyword.mockResolvedValueOnce({ results: [...rows(4), titled], nextCursor: null });
  expect(keys((await searchOpenAlexText({ query: title }, 20)).results)).toEqual([titled.key, ...keys(rows(4))]);
  expect(keywordQueries()).toEqual([title]);

  mocks.keyword.mockClear();
  mocks.keyword.mockResolvedValueOnce({ results: [...rows(3), titled], nextCursor: null })
    .mockResolvedValueOnce({ results: rows(19, "q"), nextCursor: null });
  const page = await searchOpenAlexText({ query: title }, 20);
  expect(keywordQueries()).toEqual([title, allTitleWords]);
  expect(keys(page.results)).toEqual([titled.key, ...keys(rows(19, "q"))]);
  expect(page.searchedFor).toBe(allTitleWords);
});

it("uses keywords when the title check returns papers but not that title", async () => {
  mocks.meaning.mockRejectedValue(new Error("refused"));
  mocks.keyword.mockResolvedValueOnce({ results: rows(20), nextCursor: "c1" })
    .mockResolvedValueOnce({ results: rows(20, "q"), nextCursor: "c2" });
  const page = await searchOpenAlexText({ query: title }, 20);
  expect(keys(page.results)).toEqual(keys(rows(20, "q")));
  expect(page.searchedFor).toBe(allTitleWords);
});
