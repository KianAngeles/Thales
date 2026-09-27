import { describe, expect, it } from "vitest";

// The word target a hand-added section gets — issue #109.
//
// Before this, a custom section got nothing: the add-section dialog collected
// only a title, and `addSectionAction` read a `wordTarget` the form never
// sent, so the row was written with null and the inline number input rendered
// empty. Template sections all carry an apportioned share, so the one section
// a student created by hand was the one with no target.
//
// **Derived rather than asked for.** A student typing "Definition of Terms"
// has no view on its word count at that moment — a field in the dialog would
// be skipped, leaving the same empty box with one more thing to ignore. The
// number is also not a commitment: the board already frames the paper-length
// figure as "a suggestion, and named as one", the inline control edits it, and
// the totals line stays coherent instead of counting a section whose words it
// cannot see.

import {
  addedSectionWordTarget,
  defaultWordTarget,
} from "@/src/features/research/domain/templates";
import { MAX_SECTION_WORD_TARGET } from "@/src/features/research/domain/limits";
import { wordTargetSummary } from "@/src/features/research/domain/outline";
import { ResearchLevel, ResearchPaperType } from "@prisma/client";

const total = defaultWordTarget(
  ResearchLevel.UNDERGRADUATE,
  ResearchPaperType.THESIS,
);

describe("addedSectionWordTarget", () => {
  it("gives a new section the average of the sections already there", () => {
    // 3,000 / 2,000 / 4,000 averages 3,000.
    expect(addedSectionWordTarget([3_000, 2_000, 4_000], total)).toBe(3_000);
  });

  it("rounds to fifty, as every other target in the feature does", () => {
    // 1,000 / 1,033 averages 1,016.5, and a target of 1,016 reads as a
    // calculation the student is being held to rather than a starting point.
    expect(addedSectionWordTarget([1_000, 1_033], total)).toBe(1_000);
    // Rounding up, so the direction is pinned rather than assumed.
    expect(addedSectionWordTarget([1_040, 1_040], total)).toBe(1_050);
  });

  it("ignores sections that have no target of their own", () => {
    expect(addedSectionWordTarget([2_000, null, null], total)).toBe(2_000);
  });

  it("falls back to an equal share when nothing has a target yet", () => {
    // Four existing sections, none targeted: a fifth gets a fifth of the paper.
    const target = addedSectionWordTarget([null, null, null, null], total);

    expect(target).toBe(Math.round(total / 5 / 50) * 50);
  });

  it("falls back to an equal share on an empty outline", () => {
    expect(addedSectionWordTarget([], total)).toBe(
      Math.round(total / 50) * 50,
    );
  });

  it("never exceeds the ceiling the inline editor enforces", () => {
    // A target the student could not then edit to a smaller number without
    // the form rejecting their own row would be a trap.
    expect(
      addedSectionWordTarget([MAX_SECTION_WORD_TARGET * 2], total) ?? 0,
    ).toBeLessThanOrEqual(MAX_SECTION_WORD_TARGET);
  });

  it("returns null when the project has no usable total either", () => {
    // Nothing to apportion and nothing to average. A section with no target is
    // still better than one told to write zero words.
    expect(addedSectionWordTarget([], 0)).toBeNull();
  });

  it("never returns a target below the floor", () => {
    expect(addedSectionWordTarget([10], total) ?? 0).toBeGreaterThanOrEqual(50);
  });
});

// The rest of #109: a student can still clear a target, and the board's
// "N across M sections" line used to sum over that section as if it were
// accounted for.
describe("wordTargetSummary", () => {
  it("sums the targets and counts the sections without one", () => {
    expect(
      wordTargetSummary([
        { wordTarget: 1_000 },
        { wordTarget: null },
        { wordTarget: 2_500 },
      ]),
    ).toEqual({ total: 3_500, untargeted: 1 });
  });

  it("reports nothing untargeted when every section has a target", () => {
    expect(
      wordTargetSummary([{ wordTarget: 500 }, { wordTarget: 750 }]),
    ).toEqual({ total: 1_250, untargeted: 0 });
  });

  it("is zero across the board on an empty outline", () => {
    expect(wordTargetSummary([])).toEqual({ total: 0, untargeted: 0 });
  });
});
