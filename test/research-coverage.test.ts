import { describe, expect, it } from "vitest";
import { buildCoverageWarnings } from "@/src/features/research/domain/coverage";
import type { MatrixRow } from "@/src/features/research/domain/matrix";

// Coverage warnings — pure, free, and the observations an adviser makes in
// thirty seconds that a student cannot make about their own reading.
//
// Zero AI calls, so these appear the instant a source is added rather than
// being rationed behind a generation. Observations rather than a grade, the
// same posture credibility.ts takes for one source.

const now = new Date("2026-09-07T00:00:00.000Z");

function row(overrides: Partial<MatrixRow> = {}): MatrixRow {
  return {
    sourceId: "s1",
    authors: "Reyes",
    year: 2022,
    title: "Teacher workload and burnout",
    design: "Cross-sectional survey",
    sample: "412 teachers",
    instrument: "MBI",
    setting: "Region IV-A",
    findings: ["Workload correlated with exhaustion."],
    limitations: [],
    relevance: "Measures the outcome.",
    qualifies: true,
    excludedReason: "",
    ...overrides,
  };
}

function ids(rows: MatrixRow[], subQuestions: { question: string; rationale: string }[] = []) {
  return buildCoverageWarnings({ rows, subQuestions, now }).map((w) => w.id);
}

describe("what is not in the analysis", () => {
  it("names the excluded sources and the reason for each", () => {
    // §5: never silently skipped. A source dropping out unexplained is how a
    // review quietly stops covering what its author thinks it covers.
    const warnings = buildCoverageWarnings({
      rows: [
        row(),
        row({
          sourceId: "s2",
          title: "A scan",
          qualifies: false,
          excludedReason: "No readable text is held for it.",
        }),
      ],
      subQuestions: [],
      now,
    });

    const excluded = warnings.find((w) => w.id === "excluded");

    expect(excluded?.title).toContain("1 source");
    expect(excluded?.detail).toContain("A scan");
    expect(excluded?.detail).toContain("No readable text");
  });

  it("says nothing about exclusions when there are none", () => {
    expect(ids([row(), row({ sourceId: "s2" })])).not.toContain("excluded");
  });

  it("stops after the exclusion note when nothing qualifies", () => {
    // With no included rows there is no distribution to describe, and
    // inventing warnings about an empty set would be noise.
    const warnings = ids([
      row({ qualifies: false, excludedReason: "You excluded it." }),
    ]);

    expect(warnings).toEqual(["excluded"]);
  });
});

describe("publication-year skew", () => {
  it("flags a collection that is entirely a decade old", () => {
    expect(
      ids([row({ year: 2008 }), row({ sourceId: "s2", year: 2010 })]),
    ).toContain("all-dated");
  });

  it("does not flag a collection with anything recent in it", () => {
    expect(
      ids([row({ year: 2008 }), row({ sourceId: "s2", year: 2024 })]),
    ).not.toContain("all-dated");
  });

  it("flags a suspiciously narrow window once there are enough sources", () => {
    const rows = [2021, 2022, 2022, 2023].map((year, index) =>
      row({ sourceId: `s${index}`, year }),
    );

    expect(ids(rows)).toContain("narrow-window");
  });

  it("does not call three sources a window", () => {
    const rows = [2021, 2022, 2022].map((year, index) =>
      row({ sourceId: `s${index}`, year }),
    );

    expect(ids(rows)).not.toContain("narrow-window");
  });

  it("flags sources with no year, which most styles need", () => {
    expect(ids([row(), row({ sourceId: "s2", year: null })])).toContain(
      "missing-years",
    );
  });
});

describe("method and setting concentration", () => {
  const surveys = (count: number, overrides: Partial<MatrixRow> = {}) =>
    Array.from({ length: count }, (_, index) =>
      row({ sourceId: `s${index}`, ...overrides }),
    );

  it("flags a review drawn almost entirely from one design", () => {
    const rows = [
      ...surveys(4),
      row({ sourceId: "other", design: "Ethnography", setting: "Elsewhere" }),
    ];

    expect(ids(rows)).toContain("single-method");
  });

  it("does not flag a mixed collection", () => {
    const rows = [
      row({ sourceId: "a", design: "Survey" }),
      row({ sourceId: "b", design: "Ethnography" }),
      row({ sourceId: "c", design: "RCT" }),
      row({ sourceId: "d", design: "Case study" }),
    ];

    expect(ids(rows)).not.toContain("single-method");
  });

  it("does not call three of a kind a concentration", () => {
    // Below the floor a "concentration" is just a small pile.
    expect(ids(surveys(3))).not.toContain("single-method");
  });

  it("flags a single shared setting", () => {
    expect(ids(surveys(5))).toContain("single-setting");
  });

  it("ignores blank designs rather than counting them as a group", () => {
    const rows = surveys(5, { design: "", setting: "" });

    expect(ids(rows)).not.toContain("single-method");
    expect(ids(rows)).not.toContain("single-setting");
  });
});

describe("sub-questions with nothing behind them", () => {
  it("flags one whose terms appear in no source", () => {
    const warnings = buildCoverageWarnings({
      rows: [row()],
      subQuestions: [
        { question: "How does principal leadership affect retention?", rationale: "" },
      ],
      now,
    });

    expect(warnings.map((w) => w.id)).toContain("unsupported-sub-question-0");
  });

  it("does not flag one the sources clearly touch", () => {
    const warnings = buildCoverageWarnings({
      rows: [row()],
      subQuestions: [
        { question: "How does workload relate to exhaustion?", rationale: "" },
      ],
      now,
    });

    expect(warnings.map((w) => w.id)).not.toContain("unsupported-sub-question-0");
  });

  it("says out loud that it is a keyword check, not a reading", () => {
    // The rule is a hint, and a hint presented as a verdict is worse than no
    // hint — the student would drop a sub-question on a word match.
    const warnings = buildCoverageWarnings({
      rows: [row()],
      subQuestions: [{ question: "Does principal leadership matter?", rationale: "" }],
      now,
    });

    expect(
      warnings.find((w) => w.id === "unsupported-sub-question-0")?.detail,
    ).toMatch(/keyword check, not a reading/i);
  });

  it("skips a blank sub-question", () => {
    const warnings = buildCoverageWarnings({
      rows: [row()],
      subQuestions: [{ question: "   ", rationale: "" }],
      now,
    });

    expect(warnings.map((w) => w.id)).not.toContain("unsupported-sub-question-0");
  });

  it("checks each sub-question separately", () => {
    const warnings = buildCoverageWarnings({
      rows: [row()],
      subQuestions: [
        { question: "How does workload relate to exhaustion?", rationale: "" },
        { question: "Does principal leadership matter?", rationale: "" },
      ],
      now,
    });

    expect(warnings.map((w) => w.id)).toContain("unsupported-sub-question-1");
    expect(warnings.map((w) => w.id)).not.toContain("unsupported-sub-question-0");
  });

  // The rule the product spec uses as its example of this feature's value, and
  // the case a one-row fixture cannot show: on a real collection every card
  // repeats the project's own topic words, so a match on one of them says
  // nothing about whether *this* sub-question is covered.
  describe("on a collection that shares its topic words", () => {
    // Eleven sources on screen time and attention, the shape of a real
    // project. Every card mentions "screen" and "outcomes"; none mentions
    // parental mediation, rural households, or anything close to them.
    const screenTimeRows = Array.from({ length: 11 }, (_, index) =>
      row({
        sourceId: `s${index + 1}`,
        title: `Screen time and attention outcomes, study ${index + 1}`,
        relevance: "Measures screen exposure against attention outcomes.",
        findings: [
          "Confounding is a major concern because sleep, stress, family routines, physical activity, and baseline attention can influence both media use and outcomes.",
        ],
        design: `Design ${index % 5}`,
        setting: `Setting ${index % 5}`,
        year: 2015 + (index % 8),
      }),
    );

    it("flags a sub-question whose distinctive terms appear nowhere", () => {
      const warnings = buildCoverageWarnings({
        rows: screenTimeRows,
        subQuestions: [
          {
            question:
              "How does parental screen-time mediation in rural households affect these outcomes?",
            rationale: "",
          },
        ],
        now,
      });

      expect(warnings.map((w) => w.id)).toContain("unsupported-sub-question-0");
    });

    it("stays quiet when a distinctive term does appear", () => {
      // "passive" is not the whole collection's word, and one source uses it —
      // that is real support, and warning here would cost a good sub-question.
      const rows = [
        ...screenTimeRows.slice(0, 10),
        row({
          sourceId: "s11",
          title: "Passive scrolling and attention outcomes",
          relevance: "Separates passive consumption from active posting.",
        }),
      ];

      const warnings = buildCoverageWarnings({
        rows,
        subQuestions: [
          {
            question:
              "Does passive scrolling change the association with attention?",
            rationale: "",
          },
        ],
        now,
      });

      expect(warnings.map((w) => w.id)).not.toContain(
        "unsupported-sub-question-0",
      );
    });

    it("stays quiet when every term is one the whole collection shares", () => {
      // Nothing here can discriminate, so there is no honest answer. Silence
      // beats a warning a student would act on by dropping a real
      // sub-question.
      const warnings = buildCoverageWarnings({
        rows: screenTimeRows,
        subQuestions: [
          { question: "How does screen use relate to outcomes?", rationale: "" },
        ],
        now,
      });

      expect(warnings.map((w) => w.id)).not.toContain(
        "unsupported-sub-question-0",
      );
    });
  });
});

describe("the same sentence under several sources", () => {
  // Issue #100. The R3-19 verification project's Theme 2 read as nine papers
  // converging; it was one sentence of card filler repeated nine times.
  const filler =
    "Screen time is associated with attention outcomes in adolescents across the studies reviewed.";

  it("flags a finding repeated near-verbatim across sources, naming them", () => {
    const warnings = buildCoverageWarnings({
      rows: [
        row({ sourceId: "a", title: "Paper A", findings: [filler] }),
        row({ sourceId: "b", title: "Paper B", findings: [filler] }),
        row({
          sourceId: "c",
          title: "Paper C",
          // Differs by a word — exact matching would miss the common case.
          findings: [filler.replace("adolescents", "teenagers")],
        }),
        row({
          sourceId: "d",
          title: "Paper D",
          findings: ["Parental mediation moderated the effect in rural households."],
        }),
      ],
      subQuestions: [],
      now,
    });

    const repeated = warnings.filter((w) => w.id.startsWith("repeated-finding"));

    expect(repeated).toHaveLength(1);
    expect(repeated[0].title).toBe("3 sources carry a near-identical finding");
    expect(repeated[0].detail).toContain("Paper A; Paper B; Paper C");
    expect(repeated[0].detail).not.toContain("Paper D");
  });

  it("phrases it as a prompt to check, not a verdict", () => {
    const detail = buildCoverageWarnings({
      rows: [
        row({ sourceId: "a", findings: [filler] }),
        row({ sourceId: "b", findings: [filler] }),
      ],
      subQuestions: [],
      now,
    }).find((w) => w.id.startsWith("repeated-finding"))?.detail;

    expect(detail).toContain("Check whether these papers genuinely agree");
  });

  it("ignores a short phrase two sources happen to share", () => {
    // "Sample size was small." is agreement on nothing.
    expect(
      ids([
        row({ sourceId: "a", findings: ["Sample size was small."] }),
        row({ sourceId: "b", findings: ["Sample size was small."] }),
      ]).some((id) => id.startsWith("repeated-finding")),
    ).toBe(false);
  });

  it("does not flag findings that agree in different words", () => {
    expect(
      ids([
        row({
          sourceId: "a",
          findings: ["Longer daily screen exposure predicted weaker sustained attention on the CPT."],
        }),
        row({
          sourceId: "b",
          findings: ["Adolescents with more recreational screen hours scored lower on attention tasks."],
        }),
      ]).some((id) => id.startsWith("repeated-finding")),
    ).toBe(false);
  });

  it("does not flag one card repeating itself", () => {
    // One source, one owner: a repetition inside a card is not a claim of
    // agreement between papers.
    expect(
      ids([row({ sourceId: "a", findings: [filler, filler] })]).some((id) =>
        id.startsWith("repeated-finding"),
      ),
    ).toBe(false);
  });

  it("ignores excluded sources", () => {
    expect(
      ids([
        row({ sourceId: "a", findings: [filler] }),
        row({
          sourceId: "b",
          findings: [filler],
          qualifies: false,
          excludedReason: "You excluded it.",
        }),
      ]).some((id) => id.startsWith("repeated-finding")),
    ).toBe(false);
  });

  it("counts near-identical claims in the saved synthesis", () => {
    const claim = (text: string) => ({
      text,
      sourceIds: ["a"],
      kind: "finding" as const,
    });

    const warning = buildCoverageWarnings({
      rows: [row()],
      subQuestions: [],
      now,
      themeMap: {
        themes: [
          { name: "Attention", claims: [claim(filler), claim(filler)] },
          { name: "Sleep", claims: [claim(filler), claim("Sleep mediated part of the effect.")] },
        ],
        unthemedSourceIds: [],
      },
    }).find((w) => w.id === "repeated-claims");

    expect(warning?.title).toBe("3 claims in the synthesis are near-identical");
  });

  it("still checks a saved synthesis after every source stops qualifying", () => {
    // The theme map stays on screen when its sources are later excluded, and
    // the warning must not vanish from beside it.
    const claim = { text: filler, sourceIds: ["a"], kind: "finding" as const };

    expect(
      buildCoverageWarnings({
        rows: [row({ qualifies: false, excludedReason: "You excluded it." })],
        subQuestions: [],
        now,
        themeMap: {
          themes: [{ name: "Attention", claims: [claim, claim] }],
          unthemedSourceIds: [],
        },
      }).map((w) => w.id),
    ).toEqual(["excluded", "repeated-claims"]);
  });

  it("says nothing about claims when there is no synthesis", () => {
    expect(ids([row()])).not.toContain("repeated-claims");
  });
});

describe("observations, not a grade", () => {
  it("says nothing at all about a balanced collection", () => {
    // Silence is the honest output. "No problems found" would be a judgement
    // dressed as an absence, from something that counted rows.
    const rows = [
      row({ sourceId: "a", design: "Survey", setting: "Manila", year: 2020 }),
      row({ sourceId: "b", design: "Ethnography", setting: "Cebu", year: 2022 }),
      row({ sourceId: "c", design: "RCT", setting: "Davao", year: 2018 }),
      row({ sourceId: "d", design: "Case study", setting: "Baguio", year: 2024 }),
    ];

    expect(buildCoverageWarnings({ rows, subQuestions: [], now })).toEqual([]);
  });

  it("never returns a score or a rating", () => {
    const warnings = buildCoverageWarnings({
      rows: [row({ year: 2005 }), row({ sourceId: "s2", year: 2006 })],
      subQuestions: [],
      now,
    });

    for (const warning of warnings) {
      expect(warning).not.toHaveProperty("score");
      expect(["note", "caution"]).toContain(warning.severity);
    }
  });
});

describe("cards built under the old card rules (#99)", () => {
  it("counts them once for the collection, as a note", () => {
    const warning = buildCoverageWarnings({
      rows: [
        row({ sourceId: "a", oldCardRules: true }),
        row({ sourceId: "b", oldCardRules: true }),
        row({ sourceId: "c" }),
      ],
      subQuestions: [],
      now,
    }).find((w) => w.id === "old-card-rules");

    expect(warning?.title).toBe(
      "2 cards were built before cards could leave a field empty",
    );
    expect(warning?.severity).toBe("note");
  });

  it("says nothing once every card is current", () => {
    expect(ids([row(), row({ sourceId: "b" })])).not.toContain("old-card-rules");
  });
});
