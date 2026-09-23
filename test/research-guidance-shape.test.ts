import { describe, expect, it } from "vitest";

// Reading methodology guidance after the #107 schema split.
//
// Two jobs, and the second is the one worth having tests for. The first is the
// ordinary safe-reader contract: a malformed row yields a typed default and
// never throws. The second is what happens to guidance that was **already
// stored** before the boundary existed — every brief generated before this
// change holds flat strings, and some of those strings are Run 1.
//
// Dropping all of it would be safe and wasteful. Keeping all of it would ship
// #107's defect to every student who already generated an outline. So the
// legacy shape is read through the same mood check the new one is: advisory
// text survives as a consideration, text that decides for the student does
// not. That is #107's remedy applied backwards, at no AI cost.

import {
  readGuidancePoint,
  readMethodologyGuidance,
  readSectionBrief,
} from "@/src/features/research/domain/outline";

const point = {
  decision: "Which design can answer your question without implying cause?",
  considerations: ["A cross-sectional design gives you one time point."],
  justifyAgainst: "A reader who expects a causal claim.",
};

describe("readMethodologyGuidance — the new shape", () => {
  it("reads a well-formed guidance point", () => {
    const guidance = readMethodologyGuidance({ design: point });

    expect(guidance?.design?.decision).toContain("Which design");
    expect(guidance?.design?.considerations).toEqual([
      "A cross-sectional design gives you one time point.",
    ]);
    expect(guidance?.design?.justifyAgainst).toContain("causal claim");
  });

  it("drops a point whose decision is not a question", () => {
    // Layer 1 of the boundary, at read time as well as at write time: a row
    // edited or migrated into the wrong shape does not get a free pass.
    const guidance = readMethodologyGuidance({
      design: { ...point, decision: "Use a correlational design." },
    });

    expect(guidance).toBeNull();
  });

  it("drops a point that decides inside a consideration", () => {
    const guidance = readMethodologyGuidance({
      sampling: {
        ...point,
        considerations: ["A convenience sampling method will be employed."],
      },
    });

    expect(guidance).toBeNull();
  });

  it("keeps the clean fields and drops only the offending one", () => {
    const guidance = readMethodologyGuidance({
      design: point,
      sampling: { ...point, decision: "Use convenience sampling." },
    });

    expect(guidance?.design?.decision).toContain("Which design");
    expect(guidance?.sampling).toBeNull();
  });

  it("returns null when every field is empty or rejected", () => {
    expect(readMethodologyGuidance({})).toBeNull();
    expect(
      readMethodologyGuidance({
        design: { decision: "", considerations: [], justifyAgainst: "" },
      }),
    ).toBeNull();
  });

  it("returns null for anything that is not an object", () => {
    for (const value of [null, undefined, "guidance", 3, []]) {
      expect(readMethodologyGuidance(value)).toBeNull();
    }
  });

  it("ignores non-string entries inside considerations", () => {
    const guidance = readMethodologyGuidance({
      design: { ...point, considerations: ["Real.", 7, null, { a: 1 }] },
    });

    expect(guidance?.design?.considerations).toEqual(["Real."]);
  });
});

describe("readMethodologyGuidance — briefs stored before #107", () => {
  it("keeps a legacy string that was genuinely advisory", () => {
    const guidance = readMethodologyGuidance({
      design: "Choose a design that can answer the question as asked.",
    });

    expect(guidance?.design?.considerations).toEqual([
      "Choose a design that can answer the question as asked.",
    ]);
    // No question was ever generated for it, and inventing one here would be
    // putting words in the model's mouth a month after the run.
    expect(guidance?.design?.decision).toBe("");
  });

  it("drops a legacy string that decided for the student", () => {
    // Issue #107's Run 1, exactly as it would sit in an existing row.
    const guidance = readMethodologyGuidance({
      design: "The study design will be correlational.",
      sampling: "A convenience sampling method will be employed.",
      analysis: "Pearson correlation coefficients will be calculated.",
    });

    expect(guidance).toBeNull();
  });

  it("keeps the advisory half of a mixed legacy row", () => {
    const guidance = readMethodologyGuidance({
      design: "Choose a design that matches your question.",
      sampling: "A convenience sampling method will be employed.",
    });

    expect(guidance?.design?.considerations).toHaveLength(1);
    expect(guidance?.sampling).toBeNull();
  });
});

describe("readSectionBrief carries the new guidance shape", () => {
  it("reads guidance through the brief", () => {
    const brief = readSectionBrief({
      argument: "Establish the gap.",
      methodology: { design: point },
    });

    expect(brief?.methodology?.design?.decision).toContain("Which design");
  });

  it("still yields a brief when the guidance is rejected outright", () => {
    // The rest of the brief is fine. Losing the argument because the guidance
    // was in the wrong mood would be a worse trade than losing the guidance.
    const brief = readSectionBrief({
      argument: "Establish the gap.",
      methodology: { design: "The study will be correlational." },
    });

    expect(brief?.argument).toBe("Establish the gap.");
    expect(brief?.methodology).toBeNull();
  });
});

describe("readGuidancePoint — the question is required of new guidance only", () => {
  // #112 review, P2. The two callers want different things from an empty
  // `decision`, and one reader was giving both the legacy answer.
  //
  // A migrated row has no question and never will: promoting a flat string to
  // a consideration is the whole of the backward remedy, and synthesising a
  // question for it a month later would be putting words in the model's mouth.
  // A *freshly generated* point with an empty decision is a different animal —
  // it is a response that skipped layer 1, the one part of this boundary that
  // is enforced rather than detected, and storing it renders a guidance panel
  // with no decision in it.

  it("rejects a generated point whose decision is empty", () => {
    expect(
      readGuidancePoint(
        {
          decision: "",
          considerations: ["Choose a design that matches your question."],
          justifyAgainst: "A reader who expects a causal claim.",
        },
        "design",
        { requireDecision: true },
      ),
    ).toBeNull();
  });

  it("rejects a generated point whose decision is not a question", () => {
    expect(
      readGuidancePoint(
        { ...point, decision: "Use a correlational design." },
        "design",
        { requireDecision: true },
      ),
    ).toBeNull();
  });

  it("keeps a generated point that asks one", () => {
    expect(readGuidancePoint(point, "design", { requireDecision: true }))
      .not.toBeNull();
  });

  it("still admits a legacy point with no question, by default", () => {
    const legacy = readGuidancePoint(
      "Choose a design that can answer the question as asked.",
      "design",
    );

    expect(legacy?.decision).toBe("");
    expect(legacy?.considerations).toHaveLength(1);
  });

  it("returns null for an entirely empty point either way", () => {
    // Empty is not refused — the distinction that stops a blank field buying
    // a second metered call.
    const empty = { decision: "", considerations: [], justifyAgainst: "" };

    expect(readGuidancePoint(empty, "design")).toBeNull();
    expect(readGuidancePoint(empty, "design", { requireDecision: true }))
      .toBeNull();
  });
});
