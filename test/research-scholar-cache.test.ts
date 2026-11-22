import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readScholarCache, sweepExpiredScholarCache, writeScholarCache } from "@/src/features/research/server/scholar/cache";

const cache = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findMany: vi.fn(),
  upsert: vi.fn(),
  deleteMany: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({ prisma: { scholarCacheEntry: cache } }));

const now = new Date("2026-11-22T06:00:00Z");
const work = { kind: "work", provider: "crossref", normalizedInput: "10.1234/scholarly-paper" } as const;
const search = { kind: "search", provider: "crossref", normalizedInput: '["study habits",2020,"page-2"]' } as const;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(now);
});

afterEach(() => vi.useRealTimers());

describe("scholar provider cache", () => {
  it("looks up only a fresh row and passes a hash instead of the input to Prisma", async () => {
    cache.findUnique.mockResolvedValueOnce({ payload: { results: [] } });
    expect(await readScholarCache(search)).toEqual({ results: [] });
    expect(cache.findUnique).toHaveBeenCalledWith({
      where: {
        kind_provider_cacheKey: {
          kind: search.kind,
          provider: search.provider,
          cacheKey: createHash("sha256").update(search.normalizedInput).digest("hex"),
        },
        expiresAt: { gt: now },
      },
      select: { payload: true },
    });
    cache.findUnique.mockResolvedValueOnce(null);
    expect(await readScholarCache(search)).toBeNull();
  });

  it.each([
    [search, new Date("2026-11-23T06:00:00Z")],
    [work, new Date("2026-12-22T06:00:00Z")],
  ])("upserts matching payload and expiry for %o", async (lookup, expiresAt) => {
    const payload = { records: [{ title: "Study habits" }] };
    await writeScholarCache(lookup, payload);
    expect(cache.upsert).toHaveBeenCalledWith({
      where: {
        kind_provider_cacheKey: {
          kind: lookup.kind,
          provider: lookup.provider,
          cacheKey: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
      },
      create: {
        kind: lookup.kind,
        provider: lookup.provider,
        cacheKey: expect.stringMatching(/^[0-9a-f]{64}$/),
        payload,
        expiresAt,
      },
      update: { payload, expiresAt },
    });
  });

  it("fails open when the database cannot read or write the cache", async () => {
    cache.findUnique.mockRejectedValueOnce(new Error("database unavailable"));
    cache.upsert.mockRejectedValueOnce(new Error("database unavailable"));
    expect(await readScholarCache(work)).toBeNull();
    await expect(writeScholarCache(work, { title: "Study habits" })).resolves.toBeUndefined();
  });

  it("bounds each cleanup, shares it across callers, and only deletes still-expired rows", async () => {
    cache.findMany.mockResolvedValueOnce([{ id: "expired" }]);
    const sweep = sweepExpiredScholarCache();
    expect(sweep).toBeDefined();
    expect(sweepExpiredScholarCache()).toBe(sweep);
    await sweep;
    expect(cache.findMany).toHaveBeenCalledExactlyOnceWith({
      where: { expiresAt: { lte: now } },
      orderBy: { expiresAt: "asc" },
      take: 500,
      select: { id: true },
    });
    expect(cache.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: ["expired"] }, expiresAt: { lte: now } },
    });
    expect(sweepExpiredScholarCache()).toBeUndefined();

    vi.advanceTimersByTime(10 * 60_000);
    cache.findMany.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(sweepExpiredScholarCache()).resolves.toBeUndefined();
    expect(cache.findMany).toHaveBeenCalledTimes(2);
  });
});

it("applies the migration and isolates cache identities by provider and kind", async () => {
  const db = new PGlite();
  try {
    await db.exec(readFileSync("prisma/migrations/20261122090000_add_scholar_cache/migration.sql", "utf8"));

    const insert =
      'INSERT INTO "ScholarCacheEntry" ("id", "kind", "provider", "cacheKey", "payload", "expiresAt") VALUES ($1, $2, $3, $4, $5::jsonb, $6)';
    const key = "a".repeat(64);
    const payload = '{"results":[]}';
    await db.query(insert, ["a", "search", "crossref", key, payload, "2026-11-23"]);
    await db.query(insert, ["b", "work", "crossref", key, payload, "2026-12-22"]);
    await db.query(insert, ["c", "search", "openalex", key, payload, "2026-11-23"]);
    await expect(db.query(insert, ["d", "search", "crossref", key, payload, "2026-11-23"])).rejects.toMatchObject({ code: "23505" });

    const result = await db.query(
      'SELECT indexname FROM pg_indexes WHERE tablename = $1',
      ["ScholarCacheEntry"],
    );
    expect(result.rows).toContainEqual({ indexname: "ScholarCacheEntry_expiresAt_idx" });
  } finally {
    await db.close();
  }
}, 15_000);
