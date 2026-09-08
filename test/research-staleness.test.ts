import { describe, expect, it } from "vitest";
import {
  compareSources,
  describeStaleness,
} from "@/src/features/research/server/staleness";

// Staleness, computed on read. architecture.md §3 property 3: adding a source
// marks artifacts stale and never re-runs anything — there is no scheduler in
// this app and this needs none.
//
// The Definition of Done names this directly: "adding a twelfth source marks
// the result stale without re-running anything."

describe("added, removed, unchanged", () => {
  it("is fresh when the same sources are still in scope", () => {
    const result = compareSources(["a", "b", "c"], ["a", "b", "c"]);

    expect(result.stale).toBe(false);
    expect(describeStaleness(result)).toBeNull();
  });

  it("goes stale when a twelfth source is added", () => {
    // The Definition of Done, literally.
    const eleven = Array.from({ length: 11 }, (_, i) => `s${i}`);
    const result = compareSources(eleven, [...eleven, "s11"]);

    expect(result.stale).toBe(true);
    expect(result.addedSourceIds).toEqual(["s11"]);
    expect(result.removedSourceIds).toEqual([]);
  });

  it("goes stale when a source stops qualifying", () => {
    // Excluding a source, or its document being deleted, takes it out of
    // scope — the synthesis then describes a library that no longer exists.
    const result = compareSources(["a", "b"], ["a"]);

    expect(result.stale).toBe(true);
    expect(result.removedSourceIds).toEqual(["b"]);
  });

  it("reports both directions at once", () => {
    const result = compareSources(["a", "b"], ["a", "c"]);

    expect(result.addedSourceIds).toEqual(["c"]);
    expect(result.removedSourceIds).toEqual(["b"]);
  });

  it("does not call a reorder a change", () => {
    // Dragging a row changes nothing about what the synthesis read, and a
    // banner that fired on it would train the student to ignore the banner.
    expect(compareSources(["a", "b", "c"], ["c", "a", "b"]).stale).toBe(false);
  });

  it("treats an artifact built from nothing as stale once sources exist", () => {
    expect(compareSources([], ["a"]).stale).toBe(true);
  });

  it("is fresh when both sides are empty", () => {
    expect(compareSources([], []).stale).toBe(false);
  });

  it("ignores duplicates rather than reporting a phantom change", () => {
    expect(compareSources(["a", "a"], ["a"]).stale).toBe(false);
  });
});

describe("what the banner says", () => {
  it("counts the additions", () => {
    expect(describeStaleness(compareSources(["a"], ["a", "b", "c"]))).toBe(
      "2 sources added since this was generated.",
    );
  });

  it("uses the singular for one", () => {
    expect(describeStaleness(compareSources(["a"], ["a", "b"]))).toBe(
      "1 source added since this was generated.",
    );
  });

  it("says both when both happened", () => {
    const text = describeStaleness(compareSources(["a", "b"], ["a", "c"]));

    expect(text).toContain("1 source added");
    expect(text).toContain("1 no longer in scope");
  });

  it("says nothing when nothing changed", () => {
    expect(describeStaleness(compareSources(["a"], ["a"]))).toBeNull();
  });
});
