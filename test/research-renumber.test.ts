import { describe, expect, it } from "vitest";
import { renumberStatements } from "@/src/features/research/server/renumber";

// The collision-safe renumber, sized to what moves. Since piece 2a a five-
// chapter outline is ~27 rows; two updates per row went past the database's
// 5-second transaction limit on a remote database, so a delete rolled back.
// Rows already at their final position are left out of both passes.

type Call = { id: string; position: number };
const record = (calls: Call[]) => (id: string, position: number) => {
  calls.push({ id, position });
  return { id, position } as never;
};

describe("renumberStatements", () => {
  it("parks every row below zero, then assigns from zero, when no current positions are given", () => {
    const calls: Call[] = [];
    renumberStatements(["a", "b"], record(calls));

    expect(calls).toEqual([
      { id: "a", position: -1 }, { id: "b", position: -2 },
      { id: "a", position: 0 }, { id: "b", position: 1 },
    ]);
  });

  it("leaves out rows already at their final position", () => {
    const calls: Call[] = [];
    // "c" was deleted from 0..4: a and b stay, d and e shift up by one.
    renumberStatements(["a", "b", "d", "e"], record(calls), new Map([["a", 0], ["b", 1], ["d", 3], ["e", 4]]));

    expect(calls.map((call) => call.id)).toEqual(["d", "e", "d", "e"]);
    expect(calls.slice(2)).toEqual([{ id: "d", position: 2 }, { id: "e", position: 3 }]);
    expect(calls.slice(0, 2).every((call) => call.position < 0)).toBe(true);
  });

  it("moves a new row (not yet at its place) and everything it displaces", () => {
    const calls: Call[] = [];
    renumberStatements(["A", "a1", "new", "B", "b1"], record(calls), new Map([["A", 0], ["a1", 1], ["B", 2], ["b1", 3], ["new", 4]]));

    expect(calls.slice(calls.length / 2)).toEqual([
      { id: "new", position: 2 }, { id: "B", position: 3 }, { id: "b1", position: 4 },
    ]);
  });

  it("issues nothing when nothing moves", () => {
    expect(renumberStatements(["a", "b"], record([]), new Map([["a", 0], ["b", 1]]))).toEqual([]);
  });
});
