import "server-only";

import { z } from "zod";
import type { ScholarProvider, ScholarResult } from "@/src/features/research/domain/scholar";
import { readScholarCache, writeScholarCache } from "./cache";
import { normalizeScholarResult } from "./normalize";
import { ScholarProviderError } from "./provider-http";

export const SCHOLAR_PAGE_SIZE = 25;
const pageSchema = z.object({
  total: z.number().int().nonnegative(),
  items: z.array(z.json()).max(SCHOLAR_PAGE_SIZE),
});

export type OffsetSearch = {
  query: string;
  fromYear?: number;
  toYear?: number;
  openAccessOnly?: boolean;
  type?: "article" | "review" | "preprint" | "chapter";
  offset: number;
  limit?: number;
};

export async function loadOffsetPage(
  provider: ScholarProvider,
  key: string,
  offset: number,
  load: () => Promise<unknown>,
  kind: "search" | "work" = "search",
): Promise<{results: ScholarResult[]; nextOffset: number | null}> {
  const identity = { kind, provider, normalizedInput: key } as const;
  const cached = pageSchema.safeParse(await readScholarCache(identity)).data;
  const page = cached ?? pageSchema.safeParse(await load()).data;
  if (!page) throw new ScholarProviderError("invalid-response");

  const { items, total } = page;
  const results = items.map((item) => normalizeScholarResult(provider, item)).filter((item) => item !== null);
  if (!cached && results.length === items.length) await writeScholarCache(identity, page);
  const next = offset + items.length;
  return { results, nextOffset: items.length && next < total ? next : null };
}
