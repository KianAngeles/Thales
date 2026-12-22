import "server-only";

import type { ScholarResult } from "@/src/features/research/domain/scholar";
import {
  keywordSteps, looksLikeTitle, sameTitle, searchesByMeaning, toKeywordQuery,
} from "@/src/features/research/domain/search-keywords";
import { searchOpenAlex, searchOpenAlexByMeaning } from "./openalex";

const MEANING_CURSOR = /^meaning:(\d{1,2})$/;
const ENOUGH_ROWS = 5;

export type OpenAlexPage = { provider: "openalex"; limit: number; cursor: string; keywords?: string };
type TextSearch = {
  query: string;
  fromYear?: number;
  toYear?: number;
  openAccessOnly?: boolean;
  type?: "article" | "review" | "preprint" | "chapter";
};
type TextPage = { results: ScholarResult[]; next: OpenAlexPage | null; searchedFor?: string };

const meaningPage = (limit: number, offset: number): OpenAlexPage =>
  ({ provider: "openalex", limit, cursor: "meaning:" + offset });

async function searchMeaning(search: TextSearch, limit: number, offset: number): Promise<TextPage> {
  const { results, nextOffset } = await searchOpenAlexByMeaning({ ...search, limit, offset });
  return { results, next: nextOffset === null ? null : meaningPage(limit, nextOffset) };
}

/** Searches the text as typed, or the page's keywords when it has some. */
async function searchWords(
  search: TextSearch, limit: number, { keywords, cursor }: { keywords?: string; cursor?: string } = {},
): Promise<TextPage> {
  const { results, nextCursor } = await searchOpenAlex({ ...search, query: keywords ?? search.query, limit, cursor });
  return {
    results,
    next: nextCursor ? { provider: "openalex", limit, cursor: nextCursor, ...(keywords && { keywords }) } : null,
  };
}

/** Tries fewer words until enough papers come back. Only a failed first try throws. */
async function searchKeywords(search: TextSearch, limit: number): Promise<TextPage> {
  const [first, ...wider] = keywordSteps(search.query);
  if (!first) return searchWords(search, limit);

  const run = async (words: string[]): Promise<TextPage> => {
    const page = await searchWords(search, limit, { keywords: toKeywordQuery(words) });
    return page.results.length ? { ...page, searchedFor: words.join(" ") } : page;
  };
  let found = await run(first);
  for (const words of wider) {
    if (found.results.length >= ENOUGH_ROWS) break;
    try {
      found = await run(words);
    } catch {
      break;
    }
  }
  return found;
}

/** The paper with exactly the pasted title, and the page of results it came in. */
async function findTitle(search: TextSearch, limit: number): Promise<{ match: ScholarResult; page: TextPage } | null> {
  if (!looksLikeTitle(search.query)) return null;
  try {
    const page = await searchWords(search, limit);
    const match = page.results.find((result) => sameTitle(result.title, search.query));
    return match ? { match, page } : null;
  } catch {
    return null;
  }
}

/** OpenAlex for free text: by meaning for questions and titles, by words otherwise or as a fallback. */
export async function searchOpenAlexText(search: TextSearch, limit: number, page?: OpenAlexPage): Promise<TextPage> {
  if (page) {
    const offset = MEANING_CURSOR.exec(page.cursor)?.[1];
    return offset ? searchMeaning(search, limit, Number(offset)) : searchWords(search, limit, page);
  }
  if (!searchesByMeaning(search.query)) return searchWords(search, limit);

  const [meaning, titled] = await Promise.all([
    searchMeaning(search, limit, 0).catch(() => null),
    findTitle(search, limit),
  ]);
  const match = titled?.match;
  const withoutMatch = (results: ScholarResult[]) => results.filter((result) => result.key !== match?.key);

  if (meaning?.results.length) {
    if (!match) return meaning;
    const rest = withoutMatch(meaning.results);
    return {
      results: [match, ...rest.slice(0, limit - 1)],
      // The match can push the last row off this page, so the next one starts there.
      next: rest.length < limit ? meaning.next : meaningPage(limit, limit - 1),
    };
  }

  if (!titled) return searchKeywords(search, limit);
  if (titled.page.results.length >= ENOUGH_ROWS) {
    return { ...titled.page, results: [titled.match, ...withoutMatch(titled.page.results)] };
  }
  // A keyword cursor cannot step back a row, so room for the match is left up front.
  const found = await searchKeywords(search, Math.max(1, limit - 1)).catch(() => null);
  if (!found) return { results: [titled.match], next: null };
  return { ...found, results: [titled.match, ...withoutMatch(found.results)], next: found.next && { ...found.next, limit } };
}
