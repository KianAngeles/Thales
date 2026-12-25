import { describe, expect, it } from "vitest";
import { ResearchSourceAccess, ResearchSourceState } from "@prisma/client";
import {
  buildMatrix,
  buildMatrixRow,
  exclusionReason,
  matrixToCsv,
  qualifiesForSynthesis,
  type MatrixSource,
} from "@/src/features/research/domain/matrix";
import { CARD_RULES_VERSION } from "@/src/features/research/domain/source-card";

// The literature matrix — pure, and most of the Synthesis tab's value.
//
// Zero AI calls is the property under test as much as the output is: every
// column here comes off a cached card, so the grid is a function of stored
// state. testing.md §5 wants this thorough precisely because it is free to
// verify and expensive to get wrong.

const card = {
  objective: "Whether workload predicts burnout.",
  method: {
    design: "Cross-sectional survey",
    sample: "412 teachers",
    instrument: "Maslach Burnout Inventory",
    setting: "Region IV-A",
    yearOfData: "2019",
  },
  findings: [{ claim: "Workload correlated with exhaustion.", pageRef: "p. 12" }],
  limitations: ["Single region."],
  relevanceToQuestion: "Measures the outcome directly.",
};

function source(overrides: Partial<MatrixSource> = {}): MatrixSource {
  return {
    id: "s1",
    title: "Teacher workload and burnout",
    authors: [{ family: "Reyes", given: "A." }],
    year: 2019,
    access: ResearchSourceAccess.FULL_TEXT,
    state: ResearchSourceState.READ,
    sourceCard: card,
    ...overrides,
  };
}

describe("a page inside the card's own text", () => {
  const sourceCard = { ...card, findings: [{ claim: "Scores rose (p. 12)." }, { claim: "(p. 13)" }], limitations: ["Small (p. 9)."] };

  it("is left out of the row of a card nobody edited, and kept once a student has", () => {
    expect(buildMatrixRow(source({ sourceCard, cardEditedAt: null })))
      .toMatchObject({ findings: ["Scores rose."], limitations: ["Small."] });
    expect(buildMatrixRow(source({ sourceCard, cardEditedAt: new Date() })))
      .toMatchObject({ findings: ["Scores rose (p. 12).", "(p. 13)"], limitations: ["Small (p. 9)."] });
  });
});

describe("what qualifies for a synthesis", () => {
  it("admits a full-text source that has been read and carded", () => {
    expect(qualifiesForSynthesis(source())).toBe(true);
    expect(exclusionReason(source())).toBe("");
  });

  it("refuses an abstract-only source, and says which", () => {
    const reason = exclusionReason(
      source({ access: ResearchSourceAccess.ABSTRACT_ONLY }),
    );

    expect(reason).toMatch(/abstract/i);
    expect(qualifiesForSynthesis(source({ access: ResearchSourceAccess.ABSTRACT_ONLY }))).toBe(false);
  });

  it("refuses a metadata-only source in different words", () => {
    // The two tiers fail for different reasons and a student should be able
    // to tell which they are looking at.
    const abstractOnly = exclusionReason(
      source({ access: ResearchSourceAccess.ABSTRACT_ONLY }),
    );
    const metadataOnly = exclusionReason(
      source({ access: ResearchSourceAccess.METADATA_ONLY }),
    );

    expect(metadataOnly).not.toBe(abstractOnly);
    expect(metadataOnly).toMatch(/citation/i);
  });

  it("refuses a source the student has not marked read", () => {
    expect(
      exclusionReason(source({ state: ResearchSourceState.TO_READ })),
    ).toMatch(/not marked it read/i);
  });

  it("refuses a source the student excluded, before anything else", () => {
    // Their own decision outranks every technical reason, so the message is
    // theirs rather than the system's.
    expect(
      exclusionReason(
        source({
          state: ResearchSourceState.EXCLUDED,
          access: ResearchSourceAccess.METADATA_ONLY,
        }),
      ),
    ).toMatch(/you excluded it/i);
  });

  it("refuses a full-text read source with no card", () => {
    // §5: excluded and named, never silently skipped. There is nothing for
    // the reduce step to consume.
    expect(exclusionReason(source({ sourceCard: null }))).toMatch(/no source card/i);
  });

  it("never leaves a non-qualifying source without a reason", () => {
    const cases = [
      source({ state: ResearchSourceState.EXCLUDED }),
      source({ access: ResearchSourceAccess.ABSTRACT_ONLY }),
      source({ access: ResearchSourceAccess.METADATA_ONLY }),
      source({ state: ResearchSourceState.TO_READ }),
      source({ state: ResearchSourceState.READING }),
      source({ sourceCard: null }),
    ];

    for (const entry of cases) {
      expect(exclusionReason(entry).length).toBeGreaterThan(0);
    }
  });
});

describe("the row", () => {
  it("pulls every column off the cached card", () => {
    const row = buildMatrixRow(source());

    expect(row.design).toBe("Cross-sectional survey");
    expect(row.sample).toBe("412 teachers");
    expect(row.instrument).toBe("Maslach Burnout Inventory");
    expect(row.setting).toBe("Region IV-A");
    expect(row.findings).toEqual(["Workload correlated with exhaustion."]);
    expect(row.limitations).toEqual(["Single region."]);
    expect(row.relevance).toBe("Measures the outcome directly.");
  });

  it("renders a source with no card as empty cells rather than throwing", () => {
    // A row still appears: the student needs to see the source is there and
    // why it contributes nothing.
    const row = buildMatrixRow(source({ sourceCard: null }));

    expect(row.design).toBe("");
    expect(row.findings).toEqual([]);
    expect(row.qualifies).toBe(false);
  });

  it("survives a Json column holding something else entirely", () => {
    for (const sourceCard of ["nonsense", 42, [], { findings: "no" }]) {
      expect(() => buildMatrixRow(source({ sourceCard }))).not.toThrow();
    }
  });

  it("reads the author line off the Json authors column", () => {
    expect(buildMatrixRow(source()).authors).toBe("Reyes");
    expect(buildMatrixRow(source({ authors: "not an array" })).authors).toBe("");
  });

  it("keeps a null year as null rather than inventing one", () => {
    expect(buildMatrixRow(source({ year: null })).year).toBeNull();
  });
});

describe("the grid", () => {
  it("keeps the order it was given", () => {
    const rows = buildMatrix([
      source({ id: "a" }),
      source({ id: "b" }),
      source({ id: "c" }),
    ]);

    expect(rows.map((row) => row.sourceId)).toEqual(["a", "b", "c"]);
  });

  it("is empty for an empty project", () => {
    expect(buildMatrix([])).toEqual([]);
  });
});

describe("the CSV export", () => {
  it("starts with a header row", () => {
    const csv = matrixToCsv(buildMatrix([source()]));

    expect(csv.split("\r\n")[0]).toContain('"Authors"');
    expect(csv.split("\r\n")[0]).toContain('"Relevance to question"');
  });

  it("escapes a quote in a title by doubling it", () => {
    const csv = matrixToCsv(
      buildMatrix([source({ title: 'The "burnout" construct' })]),
    );

    expect(csv).toContain('"The ""burnout"" construct"');
  });

  it("keeps a comma inside its cell", () => {
    const csv = matrixToCsv(buildMatrix([source({ title: "Workload, burnout" })]));

    expect(csv.split("\r\n")[1].split('","').length).toBe(12);
  });

  it("neutralises a title a spreadsheet would run as a formula", () => {
    // Not paranoia: a cell beginning "=" is executed on open, and quoting
    // alone does not stop it. A student's export should not be able to run
    // anything.
    const csv = matrixToCsv(
      buildMatrix([source({ title: "=HYPERLINK(\"http://evil\",\"click\")" })]),
    );

    expect(csv).toContain("\"'=HYPERLINK");
  });

  it("guards every dangerous leading character", () => {
    for (const prefix of ["=", "+", "-", "@"]) {
      const csv = matrixToCsv(buildMatrix([source({ title: `${prefix}cmd` })]));

      expect(csv).toContain(`"'${prefix}cmd"`);
    }
  });

  it("flattens multiple findings into one cell", () => {
    const csv = matrixToCsv(
      buildMatrix([
        source({
          sourceCard: {
            ...card,
            findings: [
              { claim: "First.", pageRef: "" },
              { claim: "Second.", pageRef: "" },
            ],
          },
        }),
      ]),
    );

    expect(csv).toContain('"First.; Second."');
  });

  it("says whether each row is in the synthesis, and why not", () => {
    const csv = matrixToCsv(
      buildMatrix([source({ state: ResearchSourceState.TO_READ })]),
    );

    expect(csv).toContain('"No"');
    expect(csv).toMatch(/not marked it read/i);
  });

  it("uses CRLF, which is what RFC 4180 and Excel expect", () => {
    expect(matrixToCsv(buildMatrix([source()]))).toContain("\r\n");
  });
});

// #99. The row carries whether its card came from the old card rules, so the
// coverage note can count them without a second query.
describe("cards built under the old card rules", () => {
  it("marks a card with no rules stamp", () => {
    expect(buildMatrixRow(source()).oldCardRules).toBe(true);
  });

  it("does not mark a card built under the current rules", () => {
    expect(
      buildMatrixRow(
        source({ sourceCard: { ...card, rulesVersion: CARD_RULES_VERSION } }),
      ).oldCardRules,
    ).toBe(false);
  });

  it("does not mark an old card the student has since corrected", () => {
    expect(
      buildMatrixRow(source({ cardEditedAt: new Date("2026-09-20") }))
        .oldCardRules,
    ).toBe(false);
  });

  it("does not mark a source with no card at all", () => {
    expect(buildMatrixRow(source({ sourceCard: null })).oldCardRules).toBe(false);
  });
});
