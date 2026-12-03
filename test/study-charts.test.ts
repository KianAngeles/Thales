import { describe, expect, it } from "vitest";
import {
  buildDailyReviews,
  buildDueForecast,
  DUE_CHART_DAYS,
  REVIEW_CHART_DAYS,
} from "@/src/features/flashcards/domain/study-charts";

// 2026-11-30 is a Monday.
const today = "2026-11-30";

describe("cards reviewed per day (30-day line)", () => {
  it("covers thirty days ending today when there were reviews before the window", () => {
    const result = buildDailyReviews({
      today,
      counts: new Map([
        ["2026-11-30", 7],
        ["2026-11-14", 12],
      ]),
      hasEarlierReviews: true,
    });

    expect(REVIEW_CHART_DAYS).toBe(30);
    expect(result.points).toHaveLength(30);
    expect(result.points[0]).toMatchObject({ label: "Nov 1", value: 0 });
    expect(result.points[29]).toMatchObject({ label: "Nov 30", value: 7, valueWords: "7 cards" });
    expect(result.points[13]).toMatchObject({ label: "Nov 14", value: 12 });
    expect(result.total).toBe(19);
  });

  it("starts at the first review for someone new, instead of a flat line of zeros", () => {
    const result = buildDailyReviews({
      today,
      counts: new Map([
        ["2026-11-27", 4],
        ["2026-11-29", 1],
      ]),
      hasEarlierReviews: false,
    });

    expect(result.points.map((point) => point.label)).toEqual(["Nov 27", "Nov 28", "Nov 29", "Nov 30"]);
    expect(result.points.map((point) => point.value)).toEqual([4, 0, 1, 0]);
    expect(result.points[2].valueWords).toBe("1 card");
    expect(result.total).toBe(5);
  });

  it("has no points at all before the first review, so the chart shows its empty state", () => {
    const result = buildDailyReviews({ today, counts: new Map(), hasEarlierReviews: false });

    expect(result.points).toEqual([]);
    expect(result.total).toBe(0);
  });

  it("ignores counts from outside the window", () => {
    const result = buildDailyReviews({
      today,
      counts: new Map([
        ["2026-10-31", 50],
        ["2026-12-01", 50],
        ["2026-11-30", 2],
      ]),
      hasEarlierReviews: true,
    });

    expect(result.total).toBe(2);
  });

  it("crosses a month boundary with the right labels", () => {
    const result = buildDailyReviews({
      today: "2026-03-02",
      counts: new Map([["2026-02-27", 3]]),
      hasEarlierReviews: false,
    });

    expect(result.points.map((point) => point.label)).toEqual(["Feb 27", "Feb 28", "Mar 1", "Mar 2"]);
  });
});

describe("cards coming due (7-day bars)", () => {
  it("has one bar per day for a week, starting with Today", () => {
    const result = buildDueForecast({
      today,
      dueByDay: new Map([
        ["2026-11-30", 5],
        ["2026-12-01", 3],
        ["2026-12-06", 2],
      ]),
    });

    expect(DUE_CHART_DAYS).toBe(7);
    expect(result.points.map((point) => point.label)).toEqual(["Today", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(result.points.map((point) => point.value)).toEqual([5, 3, 0, 0, 0, 0, 2]);
    expect(result.points[1].detail).toBe("Tue, Dec 1");
    expect(result.points[1].valueWords).toBe("3 cards due");
    expect(result.total).toBe(10);
  });

  it("puts every overdue card on today's bar", () => {
    const result = buildDueForecast({
      today,
      dueByDay: new Map([
        ["2026-11-02", 30],
        ["2026-11-29", 10],
        ["2026-11-30", 5],
      ]),
    });

    expect(result.points[0]).toMatchObject({ label: "Today", value: 45, valueWords: "45 cards due" });
    expect(result.total).toBe(45);
  });

  it("leaves out cards due after the week", () => {
    const result = buildDueForecast({ today, dueByDay: new Map([["2026-12-07", 9]]) });

    expect(result.points.every((point) => point.value === 0)).toBe(true);
    expect(result.total).toBe(0);
  });
});
