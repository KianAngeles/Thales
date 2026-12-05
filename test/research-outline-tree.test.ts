import { describe, expect, it } from "vitest";
import {
  chapterOf,
  moveChapter,
  movePart,
  resolveDraftSelection,
  flattenOutline,
  groupOutline,
  isChapter,
  outlineBlocksAreValid,
  partLabel,
} from "@/src/features/research/domain/outline-tree";

// Chapters and parts share one flat, contiguous, project-wide `order`, and each
// chapter is followed directly by its parts (piece 2a plan, Global Constraints).

const c = (id: string, order: number) => ({ id, parentId: null, order });
const p = (id: string, parentId: string, order: number) => ({ id, parentId, order });

describe("outline tree", () => {
  it("tells a chapter from a part", () => {
    expect(isChapter(c("A", 0))).toBe(true);
    expect(isChapter(p("a1", "A", 1))).toBe(false);
  });

  it("groups by order with each chapter's parts under it", () => {
    const g = groupOutline([c("A", 0), p("a1", "A", 1), p("a2", "A", 2), c("B", 3), p("b1", "B", 4)]);
    expect(g.map((n) => [n.chapter.id, n.parts.map((x) => x.id)])).toEqual([["A", ["a1", "a2"]], ["B", ["b1"]]]);
  });

  it("groups rows given out of order, and keeps an empty chapter", () => {
    const g = groupOutline([p("b1", "B", 3), c("B", 2), p("a1", "A", 1), c("A", 0)]);
    expect(g.map((n) => [n.chapter.id, n.parts.map((x) => x.id)])).toEqual([["A", ["a1"]], ["B", ["b1"]]]);
    expect(groupOutline([c("A", 0)])).toEqual([{ chapter: c("A", 0), parts: [] }]);
  });

  it("accepts a valid outline, including an empty chapter", () => {
    expect(outlineBlocksAreValid([c("A", 0), p("a1", "A", 1), c("B", 2), c("C", 3), p("c1", "C", 4)])).toBe(true);
    expect(outlineBlocksAreValid([])).toBe(true);
  });

  it("rejects a part separated from its chapter", () => {
    expect(outlineBlocksAreValid([c("A", 0), c("B", 1), p("a1", "A", 2)])).toBe(false);
  });

  it("rejects a part first, a gap in orders, and a part whose parent is a part", () => {
    expect(outlineBlocksAreValid([p("a1", "A", 0), c("A", 1)])).toBe(false);
    expect(outlineBlocksAreValid([c("A", 0), p("a1", "A", 2)])).toBe(false);
    expect(outlineBlocksAreValid([c("A", 0), p("a1", "A", 1), p("x", "a1", 2)])).toBe(false);
  });

  it("flattens groups back into one id sequence", () => {
    const groups = groupOutline([c("A", 0), p("a1", "A", 1), c("B", 2), p("b1", "B", 3)]);
    expect(flattenOutline([groups[1], groups[0]])).toEqual(["B", "b1", "A", "a1"]);
  });

  it("finds a part's chapter, and nothing for a chapter or an unknown id", () => {
    const rows = [c("A", 0), p("a1", "A", 1)];
    expect(chapterOf(rows, "a1")?.id).toBe("A");
    expect(chapterOf(rows, "A")).toBeNull();
    expect(chapterOf(rows, "nope")).toBeNull();
  });

  it("labels a Chapter opening by its chapter alone", () => {
    expect(partLabel("Introduction", "Chapter opening")).toBe("Introduction");
    expect(partLabel("Introduction", "Significance of the Study")).toBe("Introduction — Significance of the Study");
  });
});

describe("moving", () => {
  const rows = [c("A", 0), p("a1", "A", 1), p("a2", "A", 2), c("B", 3), p("b1", "B", 4)];

  it("moves a chapter with its whole block, and not past either end", () => {
    expect(moveChapter(rows, "B", -1)).toEqual(["B", "b1", "A", "a1", "a2"]);
    expect(moveChapter(rows, "A", 1)).toEqual(["B", "b1", "A", "a1", "a2"]);
    expect(moveChapter(rows, "A", -1)).toBeNull();
    expect(moveChapter(rows, "B", 1)).toBeNull();
  });

  it("moves a part within its chapter only", () => {
    expect(movePart(rows, "a2", -1)).toEqual(["A", "a2", "a1", "B", "b1"]);
    expect(movePart(rows, "a1", -1)).toBeNull();
    expect(movePart(rows, "a2", 1)).toBeNull();
    expect(movePart(rows, "b1", -1)).toBeNull();
  });

  it("never produces an invalid outline", () => {
    for (const id of ["A", "B"]) for (const offset of [-1, 1] as const) {
      const order = moveChapter(rows, id, offset);
      if (order) expect(outlineBlocksAreValid(order.map((x, i) => ({ ...rows.find((r) => r.id === x)!, order: i })))).toBe(true);
    }
  });
});

describe("which part ?section= opens", () => {
  const rows = [c("A", 0), p("a1", "A", 1), p("a2", "A", 2), c("E", 3), c("B", 4), p("b1", "B", 5)];

  it("opens a part by its id", () => {
    expect(resolveDraftSelection(rows, "a2")).toEqual({ kind: "part", id: "a2" });
  });

  it("opens a chapter's first part, or the empty chapter", () => {
    expect(resolveDraftSelection(rows, "B")).toEqual({ kind: "part", id: "b1" });
    expect(resolveDraftSelection(rows, "E")).toEqual({ kind: "empty-chapter", id: "E" });
  });

  it("opens the first part for a missing or unknown id, and nothing for an empty outline", () => {
    expect(resolveDraftSelection(rows, null)).toEqual({ kind: "part", id: "a1" });
    expect(resolveDraftSelection(rows, "elsewhere")).toEqual({ kind: "part", id: "a1" });
    expect(resolveDraftSelection([c("E", 0)], null)).toEqual({ kind: "empty-chapter", id: "E" });
    expect(resolveDraftSelection([], "x")).toBeNull();
  });
});

