import { UsageFeature } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queryRaw: vi.fn() }));

vi.mock("@/src/lib/db/client", () => ({
  prisma: { $queryRaw: mocks.queryRaw },
}));

import { reserveCreditsWithEntry } from "@/src/features/usage/server/period";

const reservation = {
  entryId: "entry-1",
  userId: "user-1",
  periodId: "period-1",
  feature: UsageFeature.CHAT,
  estimatedCredits: 12,
  reservationTtlMs: 5 * 60 * 1000,
};

describe("atomic usage reservation", () => {
  beforeEach(() => {
    mocks.queryRaw.mockReset();
  });

  it("updates the period and inserts its entry in one statement", async () => {
    mocks.queryRaw.mockResolvedValue([{ id: "entry-1" }]);

    await expect(reserveCreditsWithEntry(reservation)).resolves.toEqual({
      id: "entry-1",
    });
    expect(mocks.queryRaw).toHaveBeenCalledOnce();

    const statement = mocks.queryRaw.mock.calls[0][0] as { strings: string[] };
    const sql = statement.strings.join("?");
    expect(sql).toContain('UPDATE "UsagePeriod"');
    expect(sql).toContain('INSERT INTO "UsageEntry"');
    expect(sql.indexOf('UPDATE "UsagePeriod"')).toBeLessThan(
      sql.indexOf('INSERT INTO "UsageEntry"'),
    );
    expect(sql).toContain('clock_timestamp() AS "createdAt"');
    expect(sql.indexOf('UPDATE "UsagePeriod"')).toBeLessThan(
      sql.indexOf('clock_timestamp() AS "createdAt"'),
    );
    expect(sql).toContain(
      'reservation."createdAt" + (? * interval \'1 millisecond\')',
    );
  });

  it("surfaces an insert failure from the single rollback-safe statement", async () => {
    mocks.queryRaw.mockRejectedValue(new Error("usage entry insert failed"));

    await expect(reserveCreditsWithEntry(reservation)).rejects.toThrow(
      "usage entry insert failed",
    );
    expect(mocks.queryRaw).toHaveBeenCalledOnce();
  });
});
