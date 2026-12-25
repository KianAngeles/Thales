import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queryRaw: vi.fn(), findPeriod: vi.fn(), findEntries: vi.fn() }));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    $queryRaw: mocks.queryRaw,
    usagePeriod: { findFirst: mocks.findPeriod },
    usageEntry: { findMany: mocks.findEntries },
  },
}));

import {
  expiredReservationBatchSize,
  readUsageSnapshot,
  releaseReservation,
  reserveCreditsWithEntry,
  settleReservation,
  sweepExpiredReservations,
} from "@/src/features/usage/server/period";

function statementText(callIndex = 0) {
  const statement = mocks.queryRaw.mock.calls[callIndex]?.[0] as {
    strings: readonly string[];
  };

  return statement.strings.join("?").replace(/\s+/g, " ").trim();
}

describe("atomic usage-entry transitions", () => {
  beforeEach(() => mocks.queryRaw.mockReset());

  it("holds credits without asking about the day's Gemini requests", async () => {
    mocks.queryRaw.mockResolvedValue([{ id: "entry-1" }]);

    await reserveCreditsWithEntry({
      entryId: "entry-1", userId: "user-1", periodId: "period-1", feature: "CHAT",
      estimatedCredits: 12, reservationTtlMs: 1000,
    });

    expect(statementText()).toContain('"spentCredits" + "reservedCredits" + ? <= "allowanceCredits"');
    expect(statementText()).not.toContain("geminiRequest");
  });

  it("settles the entry and matching period counters in one conditional statement", async () => {
    mocks.queryRaw.mockResolvedValue([{ id: "period-1" }]);

    await expect(
      settleReservation({
        entryId: "entry-1",
        periodId: "period-1",
        actualCredits: 33,
        chargedCredits: 9,
        inputTokens: 80,
        outputTokens: 20,
        tokensMeasured: true,
        geminiCalls: 1,
        provider: "GEMINI",
        model: "gemini-test",
      }),
    ).resolves.toBe(true);

    expect(mocks.queryRaw).toHaveBeenCalledOnce();
    expect(statementText()).toContain('WITH "settled" AS ( UPDATE "UsageEntry"');
    expect(statementText()).toContain('AND "status" = \'RESERVED\'');
    expect(statementText()).toContain('UPDATE "UsagePeriod" AS "period"');
    expect(statementText()).toContain('"actualCredits" = ?');
    expect(statementText()).toContain('"spentCredits" = "period"."spentCredits" + ?');
    const statement = mocks.queryRaw.mock.calls[0]?.[0];
    expect(statement.values[0]).toBe(33);
    expect(statement.values.at(-2)).toBe(9);
    expect(statementText()).toContain(
      '"reservedCredits" = GREATEST( 0, "period"."reservedCredits" - "settled"."estimatedCredits" )',
    );
  });

  it("makes settle retries no-ops after the RESERVED claim is gone", async () => {
    mocks.queryRaw
      .mockResolvedValueOnce([{ id: "period-1" }])
      .mockResolvedValueOnce([]);
    const input = {
      entryId: "entry-1",
      periodId: "period-1",
      actualCredits: 9,
      chargedCredits: 9,
      inputTokens: 80,
      outputTokens: 20,
      tokensMeasured: true,
      geminiCalls: 1,
      provider: "GEMINI",
      model: "gemini-test",
    };

    await expect(settleReservation(input)).resolves.toBe(true);
    await expect(settleReservation(input)).resolves.toBe(false);
  });

  it("shows only the charged credits in the student breakdown", async () => {
    mocks.findPeriod.mockResolvedValue({
      id: "period-1",
      allowanceCredits: 1_000,
      geminiRequestAllowance: 18,
      spentCredits: 10,
      geminiRequests: 1,
      periodEnd: new Date("2027-01-01T00:00:00Z"),
    });
    mocks.findEntries.mockResolvedValue([]);
    mocks.queryRaw.mockResolvedValue([
      { feature: "CHAT", actualCredits: 10, spentCredits: 34, geminiRequests: 4 },
      { feature: "RESEARCH_WRITING", actualCredits: 54, spentCredits: 34, geminiRequests: 4 },
    ]);

    await expect(readUsageSnapshot({ userId: "user-1", timeZone: "UTC" })).resolves.toMatchObject({
      usedCredits: 34,
      remainingCredits: 966,
      breakdown: [
        { feature: "RESEARCH_WRITING", credits: 24 },
        { feature: "CHAT", credits: 10 },
      ],
    });
  });

  it("releases one entry's own estimate in the same statement", async () => {
    mocks.queryRaw.mockResolvedValue([{ id: "period-1" }]);

    await expect(
      releaseReservation({ entryId: "entry-1", periodId: "period-1" }),
    ).resolves.toBe(true);

    expect(mocks.queryRaw).toHaveBeenCalledOnce();
    expect(statementText()).toContain('SET "status" = \'RELEASED\'');
    expect(statementText()).toContain('AND "status" = \'RESERVED\'');
    expect(statementText()).toContain(
      '"reservedCredits" = GREATEST( 0, "period"."reservedCredits" - "released"."estimatedCredits" )',
    );
  });

  it("can safely retry after the only database statement reports failure", async () => {
    mocks.queryRaw
      .mockRejectedValueOnce(new Error("connection lost after execution"))
      .mockResolvedValueOnce([]);
    const input = { entryId: "entry-1", periodId: "period-1" };

    await expect(releaseReservation(input)).rejects.toThrow("connection lost");
    await expect(releaseReservation(input)).resolves.toBe(false);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(2);
  });

  it("claims a bounded expiry batch and releases all periods atomically", async () => {
    mocks.queryRaw.mockResolvedValue([{ count: 4 }]);

    await expect(sweepExpiredReservations("user-1")).resolves.toBe(4);

    expect(mocks.queryRaw).toHaveBeenCalledOnce();
    expect(statementText()).toContain("FOR UPDATE SKIP LOCKED");
    expect(statementText()).toContain('SET "status" = \'EXPIRED\'');
    expect(statementText()).toContain('GROUP BY "periodId"');
    expect(statementText()).toContain('UPDATE "UsagePeriod" AS "period"');
    expect(statementText()).toContain(
      '"reservedCredits" = GREATEST( 0, "period"."reservedCredits" - "released"."credits" )',
    );
    expect(mocks.queryRaw.mock.calls[0]?.[0].values).toContain(
      expiredReservationBatchSize,
    );
  });
});
