import { describe, expect, it } from "vitest";
import { readCoachRun } from "@/src/features/research/domain/question";

// The persisted coach run, read back off the row.
//
// `coachOutput` is a Json column, so what comes back is genuinely unknown: a
// half-written blob, a row from an older shape of this code, something typed
// by hand. The contract is `readProgressEventMetadata`'s — never throw, always
// return the declared shape or null — and it matters more here than usual,
// because the reader runs during the Question tab's server render. A throw
// takes down the tab holding the editor that could fix the row.

const generatedAt = new Date("2026-09-05T04:00:00.000Z");

const output = {
  topic: "Teacher workload and burnout",
  critique: "The topic names a population but no measurable outcome.",
  candidates: [
    { question: "Q1?", tradeOff: "Narrow but feasible.", feasibility: "STRONG" },
    { question: "Q2?", tradeOff: "Broader.", feasibility: "MODERATE" },
    { question: "Q3?", tradeOff: "Hard to sample.", feasibility: "WEAK" },
  ],
  warnings: ["Payroll records are rarely released."],
};

const row = {
  topic: "Teacher workload and burnout",
  coachOutput: output,
  coachGeneratedAt: generatedAt,
};

describe("reading a persisted coach run", () => {
  it("is null when the coach has never run", () => {
    expect(
      readCoachRun({ topic: null, coachOutput: null, coachGeneratedAt: null }),
    ).toBeNull();
  });

  it("reads a well-formed run", () => {
    const run = readCoachRun(row);

    expect(run?.result.critique).toBe(output.critique);
    expect(run?.result.candidates).toHaveLength(3);
    expect(run?.result.warnings).toEqual(output.warnings);
    expect(run?.generatedAt).toBe(generatedAt);
  });

  it("is null when the blob is junk, rather than throwing", () => {
    // The tab renders this during a server render. A throw here is a 500 on
    // the page holding the editor that could fix the row.
    for (const coachOutput of [
      "not an object",
      42,
      [],
      { candidates: "no" },
      { critique: "", candidates: [] },
    ]) {
      expect(() =>
        readCoachRun({ ...row, coachOutput }),
      ).not.toThrow();
      expect(readCoachRun({ ...row, coachOutput })).toBeNull();
    }
  });

  it("is null when there is output but no time to date it by", () => {
    // The panel's whole claim is that the output is dated rather than current.
    // Without a timestamp it cannot make that claim, so it shows nothing.
    expect(readCoachRun({ ...row, coachGeneratedAt: null })).toBeNull();
  });

  it("drops a malformed candidate but keeps a run that still has enough", () => {
    const run = readCoachRun({
      ...row,
      coachOutput: {
        ...output,
        candidates: [...output.candidates, { tradeOff: "no question" }],
      },
    });

    expect(run?.result.candidates).toHaveLength(3);
  });
});

describe("whether the run still describes the project's topic", () => {
  it("is current while the topic is the one it was generated for", () => {
    expect(readCoachRun(row)?.stale).toBe(false);
  });

  it("is stale once the topic has moved on", () => {
    // Otherwise the panel presents candidates for a topic the student
    // abandoned as though they were answers to the one they have now.
    const run = readCoachRun({ ...row, topic: "Something else entirely" });

    expect(run?.stale).toBe(true);
    // Still readable: the run is dated, not discarded. Throwing it away
    // silently would spend the student's next generation for them.
    expect(run?.result.candidates).toHaveLength(3);
  });

  it("does not call a retyped topic a different one", () => {
    // Same topic, typed again with different spacing or capitals. Calling
    // that stale would train the student to ignore the notice.
    expect(
      readCoachRun({ ...row, topic: "  teacher   Workload and burnout " })
        ?.stale,
    ).toBe(false);
  });

  it("is stale when the project has no topic but the run does", () => {
    expect(readCoachRun({ ...row, topic: null })?.stale).toBe(true);
  });

  it("carries the topic it was generated for, so the panel can name it", () => {
    expect(readCoachRun({ ...row, topic: "Something else" })?.topic).toBe(
      output.topic,
    );
  });
});
