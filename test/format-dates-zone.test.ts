import { expect, it } from "vitest";
import { formatDisplayDateIn } from "@/src/ui/format/dates";

it("formats the day as seen from the student's time zone", () => {
  expect(formatDisplayDateIn("2026-12-13T02:00:00.000Z", "America/Los_Angeles")).toBe("Dec 12, 2026");
  expect(formatDisplayDateIn(new Date("2026-12-13T02:00:00.000Z"), "Asia/Manila")).toBe("Dec 13, 2026");
});

it("falls back to UTC for a missing or unknown zone", () => {
  expect(formatDisplayDateIn("2026-12-13T02:00:00.000Z", null)).toBe("Dec 13, 2026");
  expect(formatDisplayDateIn("2026-12-12T23:00:00.000Z", "Not/AZone")).toBe("Dec 12, 2026");
});
