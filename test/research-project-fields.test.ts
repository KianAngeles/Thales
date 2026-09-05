import { describe, expect, it } from "vitest";
import {
  EMPTY_QUESTION_FIELDS,
  readHypotheses,
  readScope,
  readSubQuestions,
  readVariables,
} from "@/src/features/research/domain/project-fields";

// The `readProgressEventMetadata` contract, applied to R1's four Json columns:
// a malformed, truncated, or wrong-typed blob yields typed defaults and never
// throws. Json columns have no schema behind them, so every one of these
// shapes is reachable — from a half-written model response, from a column
// written by an older version of this code, or from a hand-edited row.

// Everything a Json column can hold that is not what we expect, plus the
// shapes a broken write leaves behind.
const junk = [
  null,
  undefined,
  "",
  "a string",
  0,
  42,
  true,
  false,
  [],
  [1, 2, 3],
  {},
  { unrelated: "key" },
  [{ nested: [] }],
];

describe("reading sub-questions", () => {
  it("returns an empty list for anything that is not an array", () => {
    for (const value of junk.filter((entry) => !Array.isArray(entry))) {
      expect(readSubQuestions(value)).toEqual([]);
    }
  });

  it("reads well-formed entries", () => {
    expect(
      readSubQuestions([
        { question: "What shapes workload?", rationale: "Isolates the driver." },
      ]),
    ).toEqual([
      { question: "What shapes workload?", rationale: "Isolates the driver." },
    ]);
  });

  it("drops entries missing a question rather than rendering a blank row", () => {
    expect(
      readSubQuestions([
        { rationale: "orphaned" },
        { question: "Kept?", rationale: "yes" },
      ]),
    ).toEqual([{ question: "Kept?", rationale: "yes" }]);
  });

  it("keeps a question whose rationale is missing, as an empty string", () => {
    // The rationale is the weaker half: a sub-question without one is still
    // the student's sub-question, and dropping it would lose their work.
    expect(readSubQuestions([{ question: "Kept" }])).toEqual([
      { question: "Kept", rationale: "" },
    ]);
  });

  it("ignores wrong-typed entries inside an otherwise good array", () => {
    expect(
      readSubQuestions(["string", 5, null, { question: "Survivor" }]),
    ).toEqual([{ question: "Survivor", rationale: "" }]);
  });
});

describe("reading scope", () => {
  it("defaults both lists for junk", () => {
    for (const value of junk) {
      expect(readScope(value)).toEqual({ inScope: [], delimitations: [] });
    }
  });

  it("reads well-formed scope", () => {
    expect(
      readScope({ inScope: ["Region IV-A"], delimitations: ["Not private schools"] }),
    ).toEqual({ inScope: ["Region IV-A"], delimitations: ["Not private schools"] });
  });

  it("keeps the half that is readable when the other half is not", () => {
    expect(readScope({ inScope: ["Kept"], delimitations: "not a list" })).toEqual({
      inScope: ["Kept"],
      delimitations: [],
    });
  });

  it("drops non-string members", () => {
    expect(readScope({ inScope: ["Kept", 5, null, {}], delimitations: [] })).toEqual({
      inScope: ["Kept"],
      delimitations: [],
    });
  });
});

describe("reading variables", () => {
  it("defaults all three lists for junk", () => {
    for (const value of junk) {
      expect(readVariables(value)).toEqual({
        independent: [],
        dependent: [],
        mediating: [],
      });
    }
  });

  it("reads well-formed variables", () => {
    expect(
      readVariables({
        independent: ["Workload"],
        dependent: ["Burnout"],
        mediating: ["Support"],
      }),
    ).toEqual({
      independent: ["Workload"],
      dependent: ["Burnout"],
      mediating: ["Support"],
    });
  });
});

describe("reading hypotheses", () => {
  it("defaults both strings for junk", () => {
    for (const value of junk) {
      expect(readHypotheses(value)).toEqual({
        nullHypothesis: "",
        alternativeHypothesis: "",
      });
    }
  });

  it("reads well-formed hypotheses", () => {
    expect(
      readHypotheses({
        nullHypothesis: "No relationship.",
        alternativeHypothesis: "A relationship.",
      }),
    ).toEqual({
      nullHypothesis: "No relationship.",
      alternativeHypothesis: "A relationship.",
    });
  });

  it("keeps whichever half is a string", () => {
    // Qualitative work saves neither; a half-filled row is a student who
    // started and stopped, not a bug to erase.
    expect(readHypotheses({ nullHypothesis: "Kept", alternativeHypothesis: 5 })).toEqual({
      nullHypothesis: "Kept",
      alternativeHypothesis: "",
    });
  });
});

describe("every reader, against every shape", () => {
  it("never throws", () => {
    // The blanket guarantee. A reader that throws takes the whole Question tab
    // down with it, and the row that did it cannot be edited to fix it.
    for (const value of junk) {
      expect(() => readSubQuestions(value)).not.toThrow();
      expect(() => readScope(value)).not.toThrow();
      expect(() => readVariables(value)).not.toThrow();
      expect(() => readHypotheses(value)).not.toThrow();
    }
  });

  it("exports a default matching what the readers return for nothing", () => {
    expect(EMPTY_QUESTION_FIELDS).toEqual({
      subQuestions: readSubQuestions(null),
      scope: readScope(null),
      variables: readVariables(null),
      hypotheses: readHypotheses(null),
    });
  });
});
