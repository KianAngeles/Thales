import { describe, expect, it } from "vitest";
import { buildStudyStreak } from "@/src/features/dashboard/domain/streak";
import { getZonedDayKey, resolveTimeZone } from "@/src/lib/time/zone";

describe("time-zone streak bucketing", () => {
  it("places one instant on different local days across the date line", () => {
    const instant = new Date("2026-01-01T00:30:00.000Z");

    expect(getZonedDayKey(instant, "America/Los_Angeles")).toBe("2025-12-31");
    expect(getZonedDayKey(instant, "Asia/Manila")).toBe("2026-01-01");
    expect(resolveTimeZone("not/a-zone")).toBe("UTC");
  });

  it("keeps yesterday's streak alive before today's first action", () => {
    const streak = buildStudyStreak({
      today: "2026-03-08",
      counts: new Map([
        ["2026-03-05", 1],
        ["2026-03-06", 2],
        ["2026-03-07", 1],
      ]),
      weekStartsOn: "mon",
    });

    expect(streak.currentStreak).toBe(3);
    expect(streak.activeDays).toBe(3);
    expect(streak.weeks).toHaveLength(53);
  });
});
