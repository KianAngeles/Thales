import "server-only";

import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { ScholarProvider } from "@/src/features/research/domain/scholar";
import { prisma } from "@/src/lib/db/client";
import { createLogger } from "@/src/lib/logger";

const log = createLogger("scholarCache");
const DAY_MS = 24 * 60 * 60_000;
const TTL_MS = { search: DAY_MS, work: 30 * DAY_MS };
const SWEEP_INTERVAL_MS = 10 * 60_000;
const SWEEP_BATCH_SIZE = 500;

let lastSweepAt: number | undefined;
let sweepInFlight: Promise<void> | undefined;

type ScholarLookup = {
  kind: keyof typeof TTL_MS;
  provider: ScholarProvider;
  /** Canonical query and filters (including pagination), or the normalized work ID. */
  normalizedInput: string;
};

function cacheIdentity({ kind, provider, normalizedInput }: ScholarLookup) {
  return {
    kind,
    provider,
    cacheKey: createHash("sha256").update(normalizedInput).digest("hex"),
  };
}

/** A database failure is a cache miss, so discovery can still call the provider. */
export async function readScholarCache(lookup: ScholarLookup): Promise<Prisma.JsonValue | null> {
  try {
    const entry = await prisma.scholarCacheEntry.findUnique({
      where: { kind_provider_cacheKey: cacheIdentity(lookup), expiresAt: { gt: new Date() } },
      select: { payload: true },
    });
    return entry?.payload ?? null;
  } catch {
    log.warn("read failed");
    return null;
  }
}

/** Pass only a complete, successful provider response. */
export async function writeScholarCache(lookup: ScholarLookup, payload: Prisma.InputJsonValue) {
  const identity = cacheIdentity(lookup);
  const expiresAt = new Date(Date.now() + TTL_MS[lookup.kind]);

  try {
    await prisma.scholarCacheEntry.upsert({
      where: { kind_provider_cacheKey: identity },
      create: { ...identity, payload, expiresAt },
      update: { payload, expiresAt },
    });
  } catch {
    log.warn("write failed");
  }
}

async function deleteExpiredEntries(cutoff: Date) {
  try {
    const expired = await prisma.scholarCacheEntry.findMany({
      where: { expiresAt: { lte: cutoff } },
      orderBy: { expiresAt: "asc" },
      take: SWEEP_BATCH_SIZE,
      select: { id: true },
    });
    if (expired.length === 0) return;

    // A provider response may refresh an entry between selection and deletion.
    await prisma.scholarCacheEntry.deleteMany({
      where: { id: { in: expired.map(({ id }) => id) }, expiresAt: { lte: cutoff } },
    });
  } catch {
    log.warn("expired entry cleanup failed");
  }
}

/** Called by the search route. Concurrent callers share one bounded sweep. */
export function sweepExpiredScholarCache(): Promise<void> | undefined {
  if (sweepInFlight) return sweepInFlight;
  const now = Date.now();
  if (lastSweepAt !== undefined && now - lastSweepAt < SWEEP_INTERVAL_MS) return;

  lastSweepAt = now;
  sweepInFlight = deleteExpiredEntries(new Date(now)).finally(() => {
    sweepInFlight = undefined;
  });
  return sweepInFlight;
}
