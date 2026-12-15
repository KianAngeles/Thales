import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queryRaw: vi.fn(), findPeriod: vi.fn(), findEntries: vi.fn() }));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    $queryRaw: mocks.queryRaw,
    usagePeriod: { findFirst: mocks.findPeriod },
    usageEntry: { findMany: mocks.findEntries },
  },
}));

import { readUsageSnapshot, readWeeklyUsage } from "@/src/features/usage/server/period";

function statementText() {
  const statement = mocks.queryRaw.mock.calls[0]?.[0] as { strings: readonly string[] };
  return statement.strings.join("?").replace(/\s+/g, " ").trim();
}

function statementValues() {
  return (mocks.queryRaw.mock.calls[0]?.[0] as { values: unknown[] }).values;
}

// 2026-03-01 23:30 in Manila is 15:30 UTC the same day; 2026-03-02 00:30 in
// Manila is still 2026-03-01 in UTC. Use the second to separate the two.
const manilaLateNight = new Date("2026-03-01T16:30:00Z"); // 2026-03-02 00:30 Manila

describe("readWeeklyUsage", () => {
  beforeEach(() => {
    mocks.queryRaw.mockReset();
    mocks.findPeriod.mockReset();
    mocks.findEntries.mockReset();
  });

  it("reads settled entries only, for this user, in exactly one query", async () => {
    mocks.queryRaw.mockResolvedValue([]);

    await readWeeklyUsage("user-9", "UTC", new Date("2026-03-07T12:00:00Z"));

    expect(mocks.queryRaw).toHaveBeenCalledOnce();
    expect(statementText()).toContain(`"entry"."status" = 'SETTLED'`);
    expect(statementText()).toContain('"period"."userId" = ?');
    expect(statementValues()).toContain("user-9");
  });

  it("binds the seven local day keys, taking today from the zone and not from UTC", async () => {
    mocks.queryRaw.mockResolvedValue([]);

    const week = await readWeeklyUsage("user-1", "Asia/Manila", manilaLateNight);

    expect(statementValues()).toEqual(
      expect.arrayContaining([
        "2026-02-24", "2026-02-25", "2026-02-26", "2026-02-27",
        "2026-02-28", "2026-03-01", "2026-03-02",
      ]),
    );
    expect(statementText()).toContain('"period"."dayKey" IN (');
    expect(week.rows).toHaveLength(7);
    expect(week.rows.at(-1)).toMatchObject({ dayKey: "2026-03-02", isToday: true });
  });

  it("lands a row on its period's dayKey, whatever time the entry was made", async () => {
    mocks.queryRaw.mockResolvedValue([
      { dayKey: "2026-03-01", feature: "CHAT", actualCredits: 12, spentCredits: 12 },
      { dayKey: "2026-03-02", feature: "CHAT", actualCredits: 5, spentCredits: 5 },
    ]);

    const week = await readWeeklyUsage("user-1", "Asia/Manila", manilaLateNight);

    expect(week.rows.at(-2)).toMatchObject({ dayKey: "2026-03-01", total: 12 });
    expect(week.rows.at(-1)).toMatchObject({ dayKey: "2026-03-02", total: 5 });
    expect(week.total).toBe(17);
  });

  it("applies the absorbed-credit adjustment per day, matching today's card", async () => {
    const rows = [
      { feature: "CHAT", actualCredits: 10, spentCredits: 34 },
      { feature: "RESEARCH_WRITING", actualCredits: 54, spentCredits: 34 },
    ];
    mocks.queryRaw.mockResolvedValue(rows.map((row) => ({ dayKey: "2026-03-07", ...row })));

    const week = await readWeeklyUsage("user-1", "UTC", new Date("2026-03-07T12:00:00Z"));

    expect(week.rows.at(-1)?.groups).toMatchObject({ "research-writing": 24, chat: 10 });
    expect(week.rows.at(-1)?.total).toBe(34);

    mocks.queryRaw.mockReset();
    mocks.findPeriod.mockResolvedValue({
      id: "period-1",
      allowanceCredits: 1_000,
      geminiRequestAllowance: 18,
      spentCredits: 34,
      geminiRequests: 4,
      periodEnd: new Date("2027-01-01T00:00:00Z"),
    });
    mocks.findEntries.mockResolvedValue([]);
    mocks.queryRaw.mockResolvedValue(rows.map((row) => ({ ...row, geminiRequests: 4 })));
    const snapshot = await readUsageSnapshot({ userId: "user-1", timeZone: "UTC" });

    expect(snapshot.breakdown.reduce((sum, row) => sum + row.credits, 0)).toBe(
      week.rows.at(-1)?.total,
    );
  });

  it("ignores period rows with no entries, and falls back to UTC for a bad zone", async () => {
    mocks.queryRaw.mockResolvedValue([
      { dayKey: "2026-03-07", feature: null, actualCredits: 0, spentCredits: 0 },
    ]);

    const week = await readWeeklyUsage("user-1", "Not/AZone", new Date("2026-03-07T12:00:00Z"));

    expect(week.total).toBe(0);
    expect(week.rows.at(-1)?.dayKey).toBe("2026-03-07");
  });
});
