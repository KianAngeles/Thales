import { describe, expect, it } from "vitest";
import { diagramAsText, readFrameworkDiagram } from "@/src/features/research/domain/framework-diagram";

// The Conceptual Framework diagram (research piece 2b, Task 4): structured
// output from the same Structure or Draft run, read defensively. Labels carry
// no citations and are capped; a diagram missing a required box is dropped.

describe("readFrameworkDiagram", () => {
  it("reads a valid IPO diagram", () => {
    expect(readFrameworkDiagram({ kind: "ipo", input: ["Daily screen time"], process: ["Survey"], output: ["Attention scores"] }, "ipo"))
      .toEqual({ kind: "ipo", input: ["Daily screen time"], process: ["Survey"], output: ["Attention scores"] });
  });

  it("reads a variables diagram, moderating optional", () => {
    expect(readFrameworkDiagram({ kind: "variables", independent: ["Screen time"], dependent: ["Attention"] }, "variables"))
      .toEqual({ kind: "variables", independent: ["Screen time"], dependent: ["Attention"], moderating: [] });
  });

  it("strips markers and caps labels and counts", () => {
    const d = readFrameworkDiagram({ kind: "ipo", input: ["Screen time [S1]", ...Array(9).fill("x")], process: ["a [@src]"], output: ["y".repeat(120)] }, "ipo");

    if (d?.kind !== "ipo") throw new Error("expected an IPO diagram");
    expect(d.input[0]).toBe("Screen time");
    expect(d.input).toHaveLength(6);
    expect(d.process[0]).toBe("a");
    expect(d.output[0]).toHaveLength(80);
  });

  it("drops empty and non-string labels", () => {
    expect(readFrameworkDiagram({ kind: "ipo", input: ["  ", 4, "Grade 10 students", "[S2]"], process: ["Survey"], output: ["Scores"] }, "ipo"))
      .toEqual({ kind: "ipo", input: ["Grade 10 students"], process: ["Survey"], output: ["Scores"] });
  });

  it("returns null for a missing box or the wrong kind", () => {
    expect(readFrameworkDiagram({ kind: "ipo", input: ["A"], process: [], output: ["C"] }, "ipo")).toBeNull();
    expect(readFrameworkDiagram({ kind: "ipo", input: ["A"], output: ["C"] }, "ipo")).toBeNull();
    expect(readFrameworkDiagram({ kind: "variables", independent: ["A"], dependent: ["B"] }, "ipo")).toBeNull();
    expect(readFrameworkDiagram({ kind: "variables", independent: [], dependent: ["B"] }, "variables")).toBeNull();
    expect(readFrameworkDiagram("a diagram", "ipo")).toBeNull();
    expect(readFrameworkDiagram(null, "variables")).toBeNull();
    expect(readFrameworkDiagram([1, 2], "ipo")).toBeNull();
  });
});

describe("diagramAsText", () => {
  it("writes an IPO diagram one box per line, for copying", () => {
    expect(diagramAsText({ kind: "ipo", input: ["a", "b"], process: ["c"], output: ["d"] }))
      .toBe("Input: a; b\nProcess: c\nOutput: d");
  });

  it("writes a variables diagram, leaving out an empty moderating box", () => {
    expect(diagramAsText({ kind: "variables", independent: ["Screen time"], dependent: ["Attention"], moderating: [] }))
      .toBe("Independent variables: Screen time\nDependent variables: Attention");
    expect(diagramAsText({ kind: "variables", independent: ["A"], dependent: ["B"], moderating: ["Sleep"] }))
      .toBe("Independent variables: A\nDependent variables: B\nModerating variables: Sleep");
  });
});
