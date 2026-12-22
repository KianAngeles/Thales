import { describe, expect, it } from "vitest";
import {
  countReadableWords,
  limitStudySetCount,
  MAX_STUDY_SET_ITEMS,
  parseStudySetCount,
  RECOMMENDED_STUDY_SET_COUNT,
  STUDY_SET_COUNTS,
} from "@/src/features/documents/domain/study-set-size";

describe("the sizes on offer", () => {
  it("offers 10, 20 and 30, recommending 20", () => {
    expect(STUDY_SET_COUNTS).toEqual([10, 20, 30]);
    expect(RECOMMENDED_STUDY_SET_COUNT).toBe(20);
    expect(MAX_STUDY_SET_ITEMS).toBe(30);
  });

  it.each([["10", 10], [20, 20], ["30", 30]])("reads %j as %i", (value, count) => {
    expect(parseStudySetCount(value)).toBe(count);
  });

  it.each(["15", "", "20.5", null, "1e1", [["20"]], 15, " 20", undefined])(
    "refuses %j",
    (value) => {
      expect(parseStudySetCount(value)).toBeNull();
    },
  );
});

describe("limitStudySetCount", () => {
  it("makes at most 1 item per 10 words", () => {
    expect(limitStudySetCount(30, 134)).toBe(13);
    expect(limitStudySetCount(20, 134)).toBe(13);
    expect(limitStudySetCount(10, 134)).toBe(10);
    expect(limitStudySetCount(30, 300)).toBe(30);
  });

  it("never goes under 4", () => {
    expect(limitStudySetCount(30, 12)).toBe(4);
    expect(limitStudySetCount(30, 0)).toBe(4);
  });

  it("leaves the count alone when the text can't be counted", () => {
    expect(limitStudySetCount(30, null)).toBe(30);
  });
});

describe("countReadableWords", () => {
  it("counts words and numbers", () => {
    expect(countReadableWords("  Water boils at 100 degrees.\n\nIce melts at 0.  ")).toBe(9);
    expect(countReadableWords("")).toBe(0);
  });

  it("does not count table bars and dashes", () => {
    const table = [
      "| Phase | State |",
      "|--------------------------------|--------------------------------|",
      "| ice | solid |",
      "- - - — ***",
    ].join("\n");

    expect(countReadableWords(table)).toBe(4);
  });

  it("does not take a long text without spaces for one word", () => {
    // 1,200 characters of Japanese with no spaces.
    const japanese = "水は百度で沸騰します".repeat(120);

    expect(countReadableWords(japanese)).toBe(100);
  });

  it("is fast on 300,000 characters", () => {
    const text = "word ".repeat(60_000);
    const started = performance.now();

    expect(countReadableWords(text)).toBe(60_000);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
