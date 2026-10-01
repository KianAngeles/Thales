import { describe, expect, it } from "vitest";

import {
  assignmentRefusal,
  briefFindings,
  briefInterpretations,
  buildSynthesisDigest,
  hasBriefContent,
  isUnsupported,
  ordersAreContiguous,
  readMethodologyGuidance,
  readSectionBrief,
  unassignedSourceIds,
} from "@/src/features/research/domain/outline";

// The pure half of R4, per testing.md §3: every `domain/` module a phase adds
// gets tests, and these need no mocks at all.

describe("readSectionBrief — the safe-reader contract", () => {
  const wellFormed = {
    purpose: "Organise the literature by theme.",
    avoid: "A chain of one-paragraph summaries.",
    argument: "The field disagrees about measurement.",
    literaturePoints: [
      { text: "Two studies used different instruments.", sourceIds: ["s1"], kind: "finding" },
    ],
    methodology: null,
    generic: false,
    packSourceIds: ["s1", "s2"],
  };

  it("reads a well-formed brief", () => {
    const brief = readSectionBrief(wellFormed);

    expect(brief?.purpose).toBe("Organise the literature by theme.");
    expect(brief?.literaturePoints).toHaveLength(1);
    expect(brief?.packSourceIds).toEqual(["s1", "s2"]);
    expect(brief?.generic).toBe(false);
  });

  it("returns null rather than throwing on a malformed row", () => {
    // The readProgressEventMetadata contract. A section whose brief row is
    // garbage must render as a section without a brief, which the board already
    // handles — not crash a server render.
    for (const value of [null, undefined, 0, "", "a string", [], [1, 2]]) {
      expect(readSectionBrief(value)).toBeNull();
    }
  });

  it("returns null for an object with nothing readable in it", () => {
    expect(readSectionBrief({})).toBeNull();
    expect(readSectionBrief({ purpose: "   ", argument: "" })).toBeNull();
    expect(readSectionBrief({ unrelated: true })).toBeNull();
  });

  it("survives wrong types in every field", () => {
    const brief = readSectionBrief({
      purpose: 42,
      avoid: [],
      argument: "Still readable.",
      literaturePoints: "not an array",
      methodology: "not an object",
      packSourceIds: [1, "s1", null],
    });

    expect(brief?.argument).toBe("Still readable.");
    expect(brief?.purpose).toBe("");
    expect(brief?.literaturePoints).toEqual([]);
    expect(brief?.methodology).toBeNull();
    // Non-strings filtered rather than coerced: a numeric id would resolve to
    // nothing and a coerced "1" would look like a real id.
    expect(brief?.packSourceIds).toEqual(["s1"]);
  });

  it("defaults generic to true when the flag is missing or unreadable", () => {
    // The safe direction admits more. A generic brief presented as grounded is a
    // student trusting structure nothing backs; the reverse shows a banner they
    // can ignore.
    expect(readSectionBrief({ argument: "x" })?.generic).toBe(true);
    expect(readSectionBrief({ argument: "x", generic: "no" })?.generic).toBe(true);
    expect(readSectionBrief({ argument: "x", generic: 0 })?.generic).toBe(true);
    expect(readSectionBrief({ argument: "x", generic: false })?.generic).toBe(false);
  });

  it("demotes a stored point that claims to be a finding without sources", () => {
    // §4 puts this decision in code. A row hand-edited to say `kind: "finding"`
    // with no sourceIds must not render with chips it cannot produce.
    const brief = readSectionBrief({
      argument: "x",
      literaturePoints: [{ text: "Unanchored.", sourceIds: [], kind: "finding" }],
    });

    expect(brief?.literaturePoints[0].kind).toBe("interpretation");
  });

  it("keeps an empty packSourceIds rather than inventing one", () => {
    expect(readSectionBrief({ argument: "x" })?.packSourceIds).toEqual([]);
  });
});

describe("readMethodologyGuidance", () => {
  // The shape changed in #107 and the mood check now runs at read time.
  // `research-guidance-shape.test.ts` covers both in full; this is the
  // safe-reader case that belongs beside the rest of the reader contract.
  it("reads guidance with at least one field", () => {
    const guidance = readMethodologyGuidance({
      design: {
        decision: "Which design answers the question as asked?",
        considerations: ["Justify the design against the question."],
        justifyAgainst: "A reader expecting a causal claim.",
      },
    });

    expect(guidance?.design?.considerations[0]).toContain("Justify");
    expect(guidance?.sampling).toBeNull();
  });

  it("returns null when every field is empty", () => {
    // Five empty headings read as a broken panel rather than an absent one.
    expect(
      readMethodologyGuidance({
        design: "",
        sampling: "  ",
        instrument: "",
        analysis: "",
        ethics: "",
      }),
    ).toBeNull();
  });

  it("returns null for anything that is not an object", () => {
    for (const value of [null, undefined, "guidance", 3, []]) {
      expect(readMethodologyGuidance(value)).toBeNull();
    }
  });
});

describe("findings versus interpretations", () => {
  const brief = readSectionBrief({
    argument: "x",
    literaturePoints: [
      { text: "Anchored.", sourceIds: ["s1"], kind: "finding" },
      { text: "Unanchored.", sourceIds: [], kind: "interpretation" },
    ],
  })!;

  it("separates them, so the UI can render them differently", () => {
    expect(briefFindings(brief).map((c) => c.text)).toEqual(["Anchored."]);
    expect(briefInterpretations(brief).map((c) => c.text)).toEqual(["Unanchored."]);
  });

  it("accounts for every point exactly once", () => {
    // A point in neither list would silently vanish from the brief.
    expect(
      briefFindings(brief).length + briefInterpretations(brief).length,
    ).toBe(brief.literaturePoints.length);
  });
});

describe("hasBriefContent", () => {
  it("is false for a brief with nothing in it", () => {
    expect(
      hasBriefContent({
        purpose: "",
        avoid: "",
        argument: "",
        literaturePoints: [],
        methodology: null,
        generic: true,
        genericReason: "no-synthesis",
        scope: "project",
        packSourceIds: [],
      }),
    ).toBe(false);
  });

  it("is true when only the methodology guidance is present", () => {
    expect(
      hasBriefContent({
        purpose: "",
        avoid: "",
        argument: "",
        literaturePoints: [],
        methodology: {
          design: {
            decision: "Which design answers the question?",
            considerations: ["Pick one that matches what you are asking."],
            justifyAgainst: "A reader expecting a causal claim.",
          },
          sampling: null,
          instrument: null,
          analysis: null,
          ethics: null,
        },
        generic: true,
        genericReason: "no-synthesis",
        scope: "project",
        packSourceIds: [],
      }),
    ).toBe(true);
  });
});

describe("assignmentRefusal — risk 9, as a pure rule", () => {
  const section = { id: "sec1", projectId: "p1", userId: "u1" };
  const source = { id: "s1", projectId: "p1", userId: "u1" };

  it("allows a source and section in the same project and account", () => {
    expect(assignmentRefusal(section, source)).toBeNull();
  });

  it("refuses a source from another project", () => {
    // The rule R4's testing section names explicitly: a source from project A
    // can never be assigned to a section in project B.
    const refusal = assignmentRefusal(section, {
      ...source,
      projectId: "p2",
    });

    expect(refusal).toBe(
      "A source can only be assigned to a section of the same project.",
    );
  });

  it("refuses a source from another account before comparing projects", () => {
    // Different events: a cross-account mismatch means one row is not the
    // caller's at all, where a cross-project one is a student muddling two of
    // their own papers. Only the first is a hole rather than a slip.
    const refusal = assignmentRefusal(section, {
      id: "s9",
      projectId: "p2",
      userId: "u2",
    });

    expect(refusal).toBe(
      "That source and that section do not belong to the same account.",
    );
  });

  it("refuses when either row was not found", () => {
    // Null is what an owner-scoped read returns for a row belonging to someone
    // else, so this is the same answer a stranger's id produces.
    expect(assignmentRefusal(null, source)).toBe(
      "That section could not be found.",
    );
    expect(assignmentRefusal(section, null)).toBe(
      "That source could not be found.",
    );
    expect(assignmentRefusal(null, null)).toBeTruthy();
  });
});

describe("the coverage flags", () => {
  it("flags a section with no sources", () => {
    expect(isUnsupported({ sourceIds: [] })).toBe(true);
    expect(isUnsupported({ sourceIds: ["s1"] })).toBe(false);
  });

  it("finds sources assigned nowhere", () => {
    const unassigned = unassignedSourceIds(
      ["s1", "s2", "s3"],
      [{ sourceIds: ["s1"] }, { sourceIds: ["s1", "s3"] }],
    );

    expect(unassigned).toEqual(["s2"]);
  });

  it("counts a source assigned to any section as assigned", () => {
    expect(
      unassignedSourceIds(["s1"], [{ sourceIds: [] }, { sourceIds: ["s1"] }]),
    ).toEqual([]);
  });

  it("treats every source as unassigned when there are no sections", () => {
    expect(unassignedSourceIds(["s1", "s2"], [])).toEqual(["s1", "s2"]);
  });

  it("preserves the caller's source order", () => {
    // The warning lists them; an order that differed from the library would
    // read as a different set of papers.
    expect(unassignedSourceIds(["s3", "s1", "s2"], [])).toEqual([
      "s3",
      "s1",
      "s2",
    ]);
  });
});

describe("ordersAreContiguous", () => {
  it("accepts a gapless run from zero", () => {
    expect(ordersAreContiguous([0, 1, 2, 3])).toBe(true);
    expect(ordersAreContiguous([])).toBe(true);
  });

  it("rejects a gap, a duplicate, or a non-zero start", () => {
    // data-model.md §6 keeps this in the action layer rather than a CHECK,
    // because a gap is a UI bug rather than something false taught to a student.
    expect(ordersAreContiguous([0, 2])).toBe(false);
    expect(ordersAreContiguous([0, 0])).toBe(false);
    expect(ordersAreContiguous([1, 2])).toBe(false);
  });
});

describe("buildSynthesisDigest", () => {
  const packIndexById = new Map([
    ["s1", 1],
    ["s2", 2],
  ]);

  const themeMap = {
    themes: [
      {
        name: "Measurement",
        claims: [
          {
            text: "Instruments differ across studies.",
            sourceIds: ["s1", "s2"],
            kind: "finding" as const,
          },
        ],
      },
    ],
    unthemedSourceIds: [],
  };

  const gapAnalysis = {
    gaps: [
      {
        text: "Nothing covers rural schools.",
        sourceIds: ["s2"],
        kind: "finding" as const,
      },
    ],
    justification: "",
    matchesResearchQuestion: true,
    mismatchExplanation: "",
  };

  it("renders claims with markers numbered against this pack", () => {
    const digest = buildSynthesisDigest(themeMap, gapAnalysis, packIndexById);

    expect(digest).toContain("Theme: Measurement");
    expect(digest).toContain("Instruments differ across studies. [S1] [S2]");
    expect(digest).toContain("Gaps in the literature:");
    expect(digest).toContain("Nothing covers rural schools. [S2]");
  });

  it("renumbers rather than reusing the numbering the artifact was built with", () => {
    // The bug this prevents: a source excluded from this pack shifts every index
    // after it, so a digest carrying the old numbering hands the model markers
    // that resolve to the wrong paper.
    const digest = buildSynthesisDigest(
      themeMap,
      gapAnalysis,
      new Map([
        ["s1", 4],
        ["s2", 5],
      ]),
    );

    expect(digest).toContain("[S4] [S5]");
    expect(digest).not.toContain("[S1]");
  });

  it("drops a claim whose sources are not in this pack", () => {
    // Feeding a model a finding it cannot cite is an invitation to cite it by
    // name — which is exactly what rule 5 exists to catch, arriving through
    // context we supplied ourselves.
    const digest = buildSynthesisDigest(
      themeMap,
      gapAnalysis,
      new Map([["s9", 1]]),
    );

    expect(digest).toBe("");
  });

  it("drops an interpretation, which carries no source by definition", () => {
    const digest = buildSynthesisDigest(
      {
        themes: [
          {
            name: "Speculation",
            claims: [
              { text: "Perhaps attention matters.", sourceIds: [], kind: "interpretation" },
            ],
          },
        ],
        unthemedSourceIds: [],
      },
      { ...gapAnalysis, gaps: [] },
      packIndexById,
    );

    // Not merely unmarked — absent. Passing it on would launder it into the
    // briefs as though it were grounded.
    expect(digest).toBe("");
  });

  it("omits a theme whose every claim was dropped", () => {
    const digest = buildSynthesisDigest(
      {
        themes: [
          { name: "Empty", claims: [] },
          {
            name: "Kept",
            claims: [{ text: "Real.", sourceIds: ["s1"], kind: "finding" }],
          },
        ],
        unthemedSourceIds: [],
      },
      { ...gapAnalysis, gaps: [] },
      packIndexById,
    );

    expect(digest).not.toContain("Empty");
    expect(digest).toContain("Kept");
  });

  it("returns an empty string when there is no synthesis at all", () => {
    const digest = buildSynthesisDigest(
      { themes: [], unthemedSourceIds: [] },
      {
        gaps: [],
        justification: "",
        matchesResearchQuestion: null,
        mismatchExplanation: "",
      },
      packIndexById,
    );

    expect(digest).toBe("");
  });

  it("sorts markers so a claim reads in pack order", () => {
    const digest = buildSynthesisDigest(
      {
        themes: [
          {
            name: "Order",
            claims: [
              { text: "Both.", sourceIds: ["s2", "s1"], kind: "finding" as const },
            ],
          },
        ],
        unthemedSourceIds: [],
      },
      { ...gapAnalysis, gaps: [] },
      packIndexById,
    );

    expect(digest).toContain("Both. [S1] [S2]");
  });
});

// #108: a section-scoped brief grounds only on the sources assigned to that
// section. The digest is the other way the rest of the project could get in.
describe("buildSynthesisDigest for a section-scoped pack — #108", () => {
  const sectionPack = new Map([["s1", 1]]);

  const themeMap = {
    themes: [
      {
        name: "Measurement",
        claims: [
          { text: "Instruments differ.", sourceIds: ["s1", "s2"], kind: "finding" as const },
          { text: "One scale dominates.", sourceIds: ["s1"], kind: "finding" as const },
        ],
      },
    ],
    unthemedSourceIds: [],
  };

  const gapAnalysis = {
    gaps: [],
    justification: "",
    matchesResearchQuestion: true,
    mismatchExplanation: "",
  };

  it("drops a claim that also rests on a source outside the section", () => {
    // Trimmed to [S1] it would hand the model a cross-paper claim attributed
    // to one paper, which the citation validator cannot catch: [S1] resolves.
    const digest = buildSynthesisDigest(themeMap, gapAnalysis, sectionPack, {
      requireEverySource: true,
    });

    expect(digest).not.toContain("Instruments differ.");
    expect(digest).toContain("One scale dominates. [S1]");
  });

  it("keeps the whole-project behaviour unchanged by default", () => {
    const digest = buildSynthesisDigest(themeMap, gapAnalysis, sectionPack);

    expect(digest).toContain("Instruments differ. [S1]");
  });
});

describe("readSectionBrief — grounding scope, #108", () => {
  it("reads a brief stored before #108 as project-scoped", () => {
    // Every brief written before this change drew on the whole pack, so the
    // only honest default for a row without the field is "project".
    expect(readSectionBrief({ argument: "x" })?.scope).toBe("project");
  });

  it("keeps a section scope that was stored", () => {
    expect(readSectionBrief({ argument: "x", scope: "section" })?.scope).toBe(
      "section",
    );
  });

  it("reads an old generic brief as generic for want of a synthesis", () => {
    expect(readSectionBrief({ argument: "x" })?.genericReason).toBe(
      "no-synthesis",
    );
  });

  it("keeps the reason a section brief went structural", () => {
    const brief = readSectionBrief({
      argument: "x",
      scope: "section",
      generic: true,
      genericReason: "no-section-sources",
    });

    expect(brief?.genericReason).toBe("no-section-sources");
  });

  it("has no generic reason on a grounded brief", () => {
    expect(
      readSectionBrief({ argument: "x", generic: false, genericReason: "no-synthesis" })
        ?.genericReason,
    ).toBeNull();
  });
});
