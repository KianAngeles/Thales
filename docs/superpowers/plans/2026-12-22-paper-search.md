# Paper Search Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Questions, pasted titles and keywords all bring back papers on the topic, and off-topic results are never used to fill a gap.

**Architecture:** A pure domain module decides how a query is searched and builds keywords. `openalex.ts` gains a meaning search with its own request lane. A new `openalex-text.ts` picks meaning, keywords or today's search and owns continuation. `discovery.ts` calls it and passes `searchedFor` up to the search box and the chat card.

**Tech Stack:** Next.js 16, TypeScript, Zod, Vitest, OpenAlex API.

**Spec:** `docs/superpowers/specs/2026-12-22-paper-search-design.md`

## Global Constraints

- No AI model calls, no Thales credits, no database migration, no new dependency.
- The OpenAlex key never appears in logs, errors, cache keys, fixtures or test output. Never print or edit `.env`.
- Tests never call the network. Live OpenAlex calls are allowed only in Task 2 Step 1 and Task 6 Step 2, at most 12 in total and at most 1 per second. Wait the time asked for after a 429.
- Meaning search: more than 3 words, 50 results per call, 5,000 ms timeout, at most 2 at once, cached for the existing 24 hours.
- Keywords: at most 8 words, at most 3 searches, stop at 5 or more results.
- Copy, exact: `Searched for: <words separated by spaces>` and `Question, title or keywords`.
- Papers cards already stored must still open and continue.

## Review Focus

1. Meaning search is refused for hours: every search still returns keyword results, and a refusal never puts normal searches or DOI lookups into back-off. (Tasks 2 and 3)
2. "Show more" after the day's cache has expired, while meaning search is refused: an error the student can retry. Keyword results are never mixed into a meaning list. (Task 3)
3. A card stored before this change, with a plain OpenAlex cursor: continues with its original query. (Task 3)
4. A long query with no usable keywords ("what is it about them"): today's search with the text as typed, and no "Searched for" line. (Tasks 1 and 3)
5. A pasted exact title that is also in the meaning results: shown once, first, and no other paper is lost between pages. (Task 3)

---

### Task 1: Query rules

**Files:**
- Create: `src/features/research/domain/search-keywords.ts`
- Test: `test/research-search-keywords.test.ts`

**Interfaces (produces):**
- `searchesByMeaning(query: string): boolean`
- `looksLikeTitle(query: string): boolean`
- `keywordSteps(query: string): string[][]`: word lists to try in order; `[]` when the text should be searched as typed
- `arxivKeywords(query: string): string[]`
- `toKeywordQuery(words: readonly string[]): string`
- `sameTitle(a: string, b: string): boolean`

- [ ] **Step 1: Write the failing tests**

```ts
const joined = (query: string) => keywordSteps(query).map((words) => words.join(" "));

it.each([
  ["Does social media use affect how well college students sleep?",
    ["social media college students sleep", "social media sleep"]],
  ["Is there a relationship between daily hours of social media use and Go/No-Go performance among senior high school students?",
    ["social media Go/No-Go performance senior high school students", "social media Go/No-Go performance", "social media Go/No-Go"]],
  ["What are the effects of remote work on employee productivity?",
    ["remote work employee productivity", "remote work employee"]],
  ["PORAC-SDSS: A Spatial Decision Support System for Municipal Infrastructure Maintenance and Topographical Hazard Triage in Porac, Pampanga",
    ["Spatial Decision Support System Municipal Infrastructure Maintenance Topographical", "Spatial Decision Support System Municipal Infrastructure"]],
  ["Epekto ng social media sa pagtulog ng mga estudyante",
    ["social media pagtulog estudyante", "social media pagtulog"]],
  ["How does climate change affect rice farming in the Philippines?",
    ["climate change rice farming Philippines", "climate change rice farming", "climate change rice"]],
  ["What are the study habits of nursing students?", ["study habits nursing students", "study habits nursing"]],
  ["Vitamin D and COVID-19 outcomes: a review", ["Vitamin D COVID-19 outcomes", "Vitamin D COVID-19"]],
  ["Students’ sleep and students' grades in grade 7", ["Students sleep grades grade", "sleep grades"]],
  ["Attention Is All You Need", ["Attention Need"]],
])("builds keywords for %s", (query, expected) => { expect(joined(query)).toEqual(expected); });

it("leaves short text and text with no topic words as typed", () => {
  for (const query of ["retrieval practice", "graph neural networks", "what is it about them", "Why?", "学生の睡眠と記憶に関する研究"]) {
    expect(keywordSteps(query)).toEqual([]);
  }
});

it("searches by meaning over 3 words, unless the student is steering the search", () => {
  expect(searchesByMeaning("social media sleep students")).toBe(true);
  expect(searchesByMeaning("social media sleep")).toBe(false);
  expect(searchesByMeaning('"study habits" AND recall in teens')).toBe(false);
  expect(searchesByMeaning("“study habits” of nursing students")).toBe(false);
  expect(searchesByMeaning("sleep and memory or attention")).toBe(true);
});

it("tells a title from a question", () => {
  expect(looksLikeTitle("Attention Is All You Need")).toBe(true);
  expect(looksLikeTitle("Teens plus heavy screen time equals ADHD")).toBe(true);
  expect(looksLikeTitle("How does screen time affect attention in teenagers")).toBe(false);
  expect(looksLikeTitle("Screen time and attention: is there a link?")).toBe(false);
  expect(looksLikeTitle("retrieval practice")).toBe(false);
});

it("searches joined words as one phrase", () => {
  expect(toKeywordQuery(["social", "media", "Go/No-Go"])).toBe('social media "Go/No-Go"');
});

it("gives arXiv up to 5 topic words, and nothing for short text", () => {
  expect(arxivKeywords("How can machine learning be used to predict rice crop yield?")).toEqual(["machine", "learning", "predict", "rice", "crop"]);
  expect(arxivKeywords("graph neural networks")).toEqual([]);
});

it("compares titles without case, punctuation or markup", () => {
  expect(sameTitle("Screen-time &amp; sleep: A <i>review</i>", "screen time & sleep, a review")).toBe(true);
  expect(sameTitle("Sleep and memory", "Sleep and memory in teens")).toBe(false);
  expect(sameTitle("", "")).toBe(false);
});
```

- [ ] **Step 2: Run** `npx vitest run test/research-search-keywords.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement.** The rules, in order:
  - Words: `/[\p{L}\p{N}]+(?:[-\/'’][\p{L}\p{N}]+)*/gu`.
  - `searchesByMeaning`: more than 3 words, none of `"“”`, and no `/\b(?:AND|OR|NOT)\b/`.
  - `looksLikeTitle`: `searchesByMeaning`, no `?`, and not starting with `/^(?:what|how|why|when|where|which|who|whom|whose|is|are|was|were|do|does|did|can|could|should|would|will|may|might|has|have|paano|ano|bakit)\b/i`.
  - `keywordSteps`: `[]` for 3 words or fewer. If the text before the first `:` has no space in it, start after the colon. For each word: strip a trailing `'s` or `’s`; drop one-character words except a capital letter other than A or I; drop words in `DROP`; drop repeats, ignoring case. Keep the first 8. Fewer than 2 left gives `[]`. Step 1 is all of them. Step 2 is step 1 without `PEOPLE`, only if at least 2 remain and something was removed. The last step is the last list so far without its final 2 words, but never under 3, only if that list has more than 3.
  - `arxivKeywords`: `[]` when `keywordSteps` is `[]`; otherwise the first 5 of the list without `PEOPLE`, or of all the words if fewer than 2 would remain.
  - `sameTitle`: remove tags, decode `&amp;`, lower-case, turn every run of non-letters and non-digits into one space, trim. Two empty titles are not the same.

```ts
const DROP = new Set(("a an the of and or not but to in on for with at by from about as into onto than then between among amongst across within without during after before over under through versus vs via per is are was were be been being am do does did done can could should would will may might must shall has have had having there here it its this that these those they them their we us our you your i me my he she his her who whom whose which what when where why how if whether while because so such more most less least very well much many some any all each every both other others new studies research paper papers article articles review analysis investigation investigating exploring examining understanding toward towards using use used uses user effect effects affect affects affected effective effectiveness impact impacts impacted influence influences influenced influencing role relationship relationships relation relations related association associations associated correlation correlations correlate link links linked factor factors cause causes caused lead leads changes compare compared comparison comparative difference differences differ level levels rates number amount daily hours hour frequency significant significantly case based approach start ang ng sa mga ay para paano ano bakit kung epekto nakakaapekto").split(" "));
const PEOPLE = new Set("student students pupil pupils learner learners teenager teenagers teen teens adolescent adolescents youth children child adults adult people person senior high school college university undergraduate undergraduates grade philippines filipino".split(" "));
```

- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(research): keyword rules for paper search`.

### Task 2: Meaning search with its own lane

**Files:**
- Modify: `src/features/research/server/scholar/openalex.ts`
- Create: `test/fixtures/research/openalex-semantic.json`
- Test: `test/research-scholar-openalex.test.ts`

**Interfaces (produces):**
```ts
export async function searchOpenAlexByMeaning(input: {
  query: string; fromYear?: number; toYear?: number; openAccessOnly?: boolean;
  type?: "article" | "review" | "preprint" | "chapter"; offset?: number; limit?: number;
}): Promise<{ results: ScholarResult[]; nextOffset: number | null }>
```

- [ ] **Step 1: Check the live shape** with a throwaway script (never print the key; delete it after). One `search.semantic` call with `per_page=50` and the app's `select=WORK_FIELDS`, then one each with `filter=publication_year:1000-2010`, `type:book-chapter`, `type:preprint`. Note the `meta` keys, whether `select` works, and the size of the 50-result response. If a filter returns a 400, stop and report. If every call is refused for 15 minutes, carry on with a fixture shaped as `{ meta: { count: 2 }, results: [...] }` and say so in the report. Save the fixture with 2 works.

- [ ] **Step 2: Write the failing tests**

```ts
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
```

  Also assert: two pending meaning searches make a third reject with `busy` while `searchOpenAlex` still resolves, and `AbortSignal.timeout` (spied) gets 5,000 for a meaning search and 8,000 for a normal one.

- [ ] **Step 3: Run** `npx vitest run test/research-scholar-openalex.test.ts`. Expected: the new tests FAIL, the existing ones PASS.
- [ ] **Step 4: Implement.** Replace the module-level `inFlight` and `backoffUntil` with a lane object `{ inFlight, backoffUntil, max, timeoutMs }`: `main` (4, 8,000) and `meaning` (2, 5,000). `requestOpenAlex` takes the lane. Cache key: `JSON.stringify(["meaning", url.searchParams.toString()])`, built before the key is added. Cache payload: `{ results }` with only the rows that normalise. Default `offset` 0 and `limit` 25. Keep OpenAlex's order. The lower year defaults to 1000 and the upper to the current UTC year plus 1, read from `Date.now()`; pad years to 4 digits as now.
- [ ] **Step 5: Run** again. Expected: PASS.
- [ ] **Step 6: Commit** `feat(research): OpenAlex search by meaning`.

### Task 3: Choosing the search

**Files:**
- Create: `src/features/research/server/scholar/openalex-text.ts`
- Modify: `src/features/research/server/scholar/discovery.ts`, `src/features/research/server/scholar/search-for-project.ts`
- Test: create `test/research-scholar-openalex-text.test.ts`; modify `test/research-scholar-discovery.test.ts`

**Interfaces:**
- Consumes: Task 1's functions, `searchOpenAlex`, `searchOpenAlexByMeaning`.
- Produces:
```ts
export type OpenAlexPage = { provider: "openalex"; limit: number; cursor: string; keywords?: string };
export async function searchOpenAlexText(
  search: { query: string; fromYear?: number; toYear?: number; openAccessOnly?: boolean; type?: "article" | "review" | "preprint" | "chapter" },
  limit: number, page?: OpenAlexPage,
): Promise<{ results: ScholarResult[]; next: OpenAlexPage | null; searchedFor?: string }>
```
- `discoverScholarWorks` and the `ok: true` result of `searchScholarForProject` gain `searchedFor?: string`.

**Rules:**
- A meaning page's cursor is `"meaning:" + offset` (matched by `/^meaning:(\d{1,2})$/`). A keyword page carries the exact keyword query in `keywords`. A page with neither is today's search with the stored query.
- First page: not `searchesByMeaning` means today's search. Otherwise run the meaning search, together with the title check when `looksLikeTitle` (`searchOpenAlex` with `limit: 5`; a failure counts as no match).
- Meaning search throws or returns no rows: try each `keywordSteps` list with `toKeywordQuery`, stopping at 5 or more rows. Keep the last list that succeeded; `searchedFor` is its words joined by spaces, set only when rows came back. If a later try fails, keep the earlier rows. If the first try fails, throw. With no steps, run today's search on the text as typed, without `searchedFor`.
- Title match: put it first and drop the same key from the rest. The page holds `limit` rows including it, and the next page starts at the first row not shown. For keywords, wait for the title check first and ask for `limit - 1`.
- Continuing a meaning page never falls back to keywords. It throws.

- [ ] **Step 1: Write the failing tests** in `test/research-scholar-openalex-text.test.ts`, mocking `openalex.ts`. `rows(n, prefix)` builds results with distinct keys and titles; `question` is "Does social media use affect how well college students sleep?".

```ts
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
```

  Further cases, one test each:
  - The exact paper is also in the meaning rows: shown once and first, with no row skipped between pages.
  - The meaning search returns `[]`: keywords are used.
  - "what is it about them", meaning refused: `searchOpenAlex` gets the text as typed and `searchedFor` is undefined.
  - "retrieval practice" and `"study habits" AND recall in teens`: `searchOpenAlex` only.
  - A stored page `{ provider: "openalex", limit: 15, cursor: "old" }` with a long query: `searchOpenAlex` gets the original query and `cursor: "old"`.
  - Continuing `meaning:20` when refused: rejects, and `searchOpenAlex` is not called.
  - Meaning refused and the first keyword try fails: rejects.
  - All steps return 0 rows: `results: []`, `next: null`, `searchedFor` undefined.

- [ ] **Step 2: Add discovery tests.** OpenAlex answers with 0 results: Crossref is not called and the result is `{ unavailable: false, results: [], failed: [] }`. OpenAlex throws: Crossref is called, as today. `searchedFor` passes through discovery and `searchScholarForProject`. `searchScholarSchema` keeps `keywords` on an OpenAlex page, accepts one without it, and rejects one over 300 characters.
- [ ] **Step 3: Run** `npx vitest run test/research-scholar-openalex-text.test.ts test/research-scholar-discovery.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement** `searchOpenAlexText` and wire it into `searchProvider`. Add `keywords: z.string().min(3).max(300).optional()` to the OpenAlex page schema. In the automatic branch, call Crossref only when the OpenAlex attempt returned `null`. Update the existing discovery test that expected Crossref after an empty OpenAlex page, and list it in the report.
- [ ] **Step 5: Run** the same command plus `test/research-chat-search.test.ts` and `test/research-chat-papers-more.test.ts`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(research): pick the right paper search for the query`.

### Task 4: arXiv keywords

**Files:** Modify `src/features/research/server/scholar/arxiv.ts`; test `test/research-scholar-providers.test.ts`.

- [ ] **Step 1: Failing test.** `searchArxiv({ query: "How can machine learning be used to predict rice crop yield?", offset: 0 })` sends `search_query` equal to `all:"machine" AND all:"learning" AND all:"predict" AND all:"rice" AND all:"crop"`. With `fromYear: 2020`, the same terms are followed by the existing `submittedDate` clause. The existing short-query test stays unchanged.
- [ ] **Step 2: Run** `npx vitest run test/research-scholar-providers.test.ts`. Expected: the new test FAILS.
- [ ] **Step 3: Implement** with `arxivKeywords`; an empty list keeps the current phrase. Escape each word as now.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `fix(research): search arXiv with keywords`.

### Task 5: Show the student what was searched

**Files:**
- Modify: `src/features/research/domain/chat-reply.ts`, `src/features/research/server/chat-search.ts`, `src/features/research/ui/chat-papers-card.tsx`, `src/features/research/ui/scholar-search.tsx`, `app/api/research/search/route.ts`
- Test: `test/research-chat-search.test.ts`, `test/research-chat-papers-more.test.ts`, `test/research-chat-papers-card.test.tsx`, `test/research-scholar-ui.test.tsx`

**Interfaces:** `PapersCard` gains `searchedFor?: string` (stored, `z.string().max(300).optional()`). The search route's JSON gains `searchedFor?: string`.

- [ ] **Step 1: Failing tests**
  - Chat: a search result with `searchedFor` is stored on the card. Without it, the stored card has no such field.
  - "Show more": the saved card keeps `searchedFor`, and a page's `keywords` reaches `searchScholarForProject` unchanged when its limit is shrunk.
  - Card: shows `Searched for: social media sleep` as text under the title. Without the field, the words "Searched for" are absent. A card stored before this change still reads.
  - Search box: shows the line above the results, and still shows it after "Load more" when the second response has no `searchedFor`. A new search without it removes the line. The field's label is `Question, title or keywords`.
- [ ] **Step 2: Run** the four test files. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Style both lines `text-meta text-muted`, no amber. `wrap-anywhere` in the card. In the search box use `role="status"`.
- [ ] **Step 4: Run** the four files. Expected: PASS.
- [ ] **Step 5: Commit** `feat(research): show the keywords a search used`.

### Task 6: Verify and open the PR

- [ ] **Step 1:** Run the full test suite, type check, lint and production build. Expected: all pass.
- [ ] **Step 2:** Within the live-call limit, run the real `searchOpenAlexText` through a throwaway script for: the social media and sleep question, the Go/No-Go question, the PORAC title, "Attention Is All You Need" and "retrieval practice". For each, report which search was used, the time, and the first 5 titles. Delete the script.
- [ ] **Step 3:** Update `docs/research/roadmap.md` or `docs/research/testing.md` only where they describe paper search.
- [ ] **Step 4:** Use superpowers:requesting-code-review on the whole branch, with the Review Focus list. Fix what it finds, tests first.
- [ ] **Step 5:** Open the PR. Do not merge.
