import { describe, expect, it } from "vitest";
import { UsageFeature } from "@prisma/client";
import { buildWeeklyUsage, lastSevenDayKeys } from "@/src/features/usage/domain/weekly-usage";

describe("lastSevenDayKeys", () => {
  it("runs oldest first, ending on today, across a month boundary", () => {
    expect(lastSevenDayKeys("2026-03-01")).toEqual([
      "2026-02-23",
      "2026-02-24",
      "2026-02-25",
      "2026-02-26",
      "2026-02-27",
      "2026-02-28",
      "2026-03-01",
    ]);
  });
});

describe("buildWeeklyUsage", () => {
  const today = "2026-03-01";

  it("gives seven zero rows and no top group when nothing was used", () => {
    const week = buildWeeklyUsage(today, []);
    expect(week.rows).toHaveLength(7);
    expect(week.rows.every((r) => r.total === 0)).toBe(true);
    expect(week.rows.map((r) => r.isToday)).toEqual([false, false, false, false, false, false, true]);
    expect(week.total).toBe(0);
    expect(week.top).toBeNull();
  });

  it("groups a day's features and names the top group", () => {
    const week = buildWeeklyUsage(today, [
      { dayKey: "2026-02-27", feature: UsageFeature.CHAT, credits: 60 },
      { dayKey: "2026-02-27", feature: UsageFeature.RESEARCH_SOURCE_CARD, credits: 40 },
    ]);
    const row = week.rows.find((r) => r.dayKey === "2026-02-27")!;
    expect(row.total).toBe(100);
    expect(row.groups).toEqual({ "research-writing": 0, chat: 60, "study-material": 0, sources: 40 });
    expect(week.total).toBe(100);
    expect(week.top).toEqual({ group: "chat", label: "Chat replies", percent: 60 });
  });

  it("ignores sums outside the seven days", () => {
    const week = buildWeeklyUsage(today, [
      { dayKey: "2026-02-22", feature: UsageFeature.CHAT, credits: 500 },
      { dayKey: "2026-03-02", feature: UsageFeature.CHAT, credits: 500 },
      { dayKey: today, feature: UsageFeature.CHAT, credits: 5 },
    ]);
    expect(week.total).toBe(5);
  });

  it("makes today's row equal a direct sum of that day's sums", () => {
    const sums = [
      { dayKey: today, feature: UsageFeature.RESEARCH_WRITING, credits: 12 },
      { dayKey: today, feature: UsageFeature.SUMMARY, credits: 7 },
      { dayKey: today, feature: UsageFeature.QUIZ, credits: 3 },
      { dayKey: "2026-02-28", feature: UsageFeature.CHAT, credits: 99 },
    ];
    const week = buildWeeklyUsage(today, sums);
    const todayRow = week.rows[6];
    expect(todayRow.isToday).toBe(true);
    expect(todayRow.total).toBe(sums.filter((s) => s.dayKey === today).reduce((n, s) => n + s.credits, 0));
    expect(todayRow.groups["study-material"]).toBe(10);
  });

  it("breaks a tie by label order", () => {
    const week = buildWeeklyUsage(today, [
      { dayKey: today, feature: UsageFeature.CHAT, credits: 50 },
      { dayKey: today, feature: UsageFeature.RESEARCH_WRITING, credits: 50 },
    ]);
    expect(week.top).toEqual({ group: "research-writing", label: "Research writing", percent: 50 });
  });
});
