import { describe, expect, it } from "vitest";
import {
  CARD_RULES_VERSION,
  cardPredatesEmptyFields,
  EMPTY_FIELDS_RULES_VERSION,
  EMPTY_SOURCE_CARD,
  mergeEditedCard,
  readCardRulesVersion,
  readSourceCard,
} from "@/src/features/research/domain/source-card";
import { MAX_CARD_FINDINGS } from "@/src/features/research/domain/limits";

// The cached structured read — architecture.md §3's map step, stored as Json.
//
// Same contract as every other Json reader here (readProgressEventMetadata):
// never throw, return the declared shape or null. It matters twice over for
// this column, because the card is the unit the reduce step consumes. A reader
// that threw would take down the Sources tab; one that invented a default
// would feed a synthesis a paper nobody read.

const card = {
  objective: "Whether workload predicts burnout among secondary teachers.",
  method: {
    design: "Cross-sectional survey",
    sample: "412 teachers across 14 schools",
    instrument: "Maslach Burnout Inventory",
    setting: "Region IV-A public secondary schools",
    yearOfData: "2019",
  },
  findings: [
    { claim: "Workload correlated with emotional exhaustion.", pageRef: "p. 12" },
    { claim: "The effect was weaker for teachers with 10+ years.", pageRef: "p. 14" },
  ],
  limitations: ["Single region.", "Self-reported workload."],
  relevanceToQuestion: "Directly measures the outcome this project asks about.",
};

describe("reading a well-formed card", () => {
  it("keeps every field", () => {
    const read = readSourceCard(card);

    expect(read?.objective).toBe(card.objective);
    expect(read?.method.design).toBe("Cross-sectional survey");
    expect(read?.method.yearOfData).toBe("2019");
    expect(read?.findings).toHaveLength(2);
    expect(read?.limitations).toEqual(card.limitations);
    expect(read?.relevanceToQuestion).toBe(card.relevanceToQuestion);
  });

  it("keeps a finding's page anchor as the text the extraction gave", () => {
    // Free text, not a parsed number: page numbering is not reliably
    // parseable and "§3.2" is a legitimate anchor.
    expect(readSourceCard(card)?.findings[0].pageRef).toBe("p. 12");
  });
});

describe("cards that arrive damaged", () => {
  it("returns null for anything that is not an object", () => {
    for (const value of [null, undefined, "card", 42, []]) {
      expect(readSourceCard(value)).toBeNull();
    }
  });

  it("never throws, whatever is in the column", () => {
    for (const value of [
      { findings: "no" },
      { method: 7 },
      { findings: [null, 3, { claim: {} }] },
      { limitations: { a: 1 } },
      { objective: { nested: true } },
    ]) {
      expect(() => readSourceCard(value)).not.toThrow();
    }
  });

  it("returns null when there is neither an objective nor a finding", () => {
    // Everything else on a card describes a reading. With no objective and
    // nothing found, there is no reading to describe — and rendering an empty
    // card would tell the student the source had been processed.
    expect(readSourceCard({ limitations: ["Single region."] })).toBeNull();
  });

  it("keeps a card that has findings but lost its objective", () => {
    const read = readSourceCard({ ...card, objective: "" });

    expect(read?.findings).toHaveLength(2);
    expect(read?.objective).toBe("");
  });

  it("keeps a card that has an objective but no findings yet", () => {
    const read = readSourceCard({ ...card, findings: [] });

    expect(read?.objective).toBe(card.objective);
    expect(read?.findings).toEqual([]);
  });
});

describe("findings", () => {
  it("drops a finding with no claim rather than rendering a bare anchor", () => {
    const read = readSourceCard({
      ...card,
      findings: [...card.findings, { pageRef: "p. 20" }],
    });

    expect(read?.findings).toHaveLength(2);
  });

  it("keeps a finding whose anchor is missing", () => {
    // §5: a finding without an anchor is allowed and rendered without one.
    // Anchors are never invented, so the alternative would be dropping a real
    // finding because the extraction lost its page numbers.
    const read = readSourceCard({
      ...card,
      findings: [{ claim: "Workload predicted exhaustion." }],
    });

    expect(read?.findings).toEqual([
      {
        claim: "Workload predicted exhaustion.",
        pageRef: "",
        id: "",
        quote: "",
        pdfPage: null,
        section: null,
      },
    ]);
  });

  it("caps how many findings one card can carry", () => {
    const read = readSourceCard({
      ...card,
      findings: Array.from({ length: MAX_CARD_FINDINGS + 6 }, (_, index) => ({
        claim: `Finding ${index}`,
        pageRef: "",
      })),
    });

    expect(read?.findings).toHaveLength(MAX_CARD_FINDINGS);
  });
});

describe("the method block", () => {
  it("fills every slot, so the card renders without a guard per field", () => {
    const read = readSourceCard({ objective: "O", method: null });

    expect(read?.method).toEqual({
      design: "",
      sample: "",
      instrument: "",
      setting: "",
      yearOfData: "",
    });
  });

  it("keeps the parts of a half-written method block", () => {
    const read = readSourceCard({
      objective: "O",
      method: { design: "RCT", sample: 400 },
    });

    expect(read?.method.design).toBe("RCT");
    // A number is not a sample description. Dropped rather than stringified,
    // because "400" alone would read as a sample the model never stated.
    expect(read?.method.sample).toBe("");
  });
});

describe("relevance to the project's question", () => {
  it("is empty rather than invented when no question was saved", () => {
    // R2 depends on R1 only softly: with no research question the card is
    // generated without this field rather than against a guessed one.
    expect(readSourceCard({ objective: "O" })?.relevanceToQuestion).toBe("");
  });
});

describe("the empty card", () => {
  it("matches what a card with nothing in it reads as", () => {
    // Derived from the reader rather than written out, so it cannot drift
    // from what an actual blank card produces.
    expect(EMPTY_SOURCE_CARD.findings).toEqual([]);
    expect(EMPTY_SOURCE_CARD.limitations).toEqual([]);
    expect(EMPTY_SOURCE_CARD.method.design).toBe("");
    expect(EMPTY_SOURCE_CARD.objective).toBe("");
  });
});

// #99. Cards from the first prompt filled silent fields with filler. They are
// not regenerated behind the student's back, so each has to be able to say
// which rules built it.
describe("the rules a card was built under", () => {
  it("reads a card with no stamp as the original rules", () => {
    expect(readCardRulesVersion({ objective: "O" })).toBe(1);
  });

  it("reads the stamp a generation writes", () => {
    expect(
      readCardRulesVersion({ objective: "O", rulesVersion: CARD_RULES_VERSION }),
    ).toBe(CARD_RULES_VERSION);
  });

  it("never throws on a damaged stamp, and reads it as the original rules", () => {
    for (const rulesVersion of ["2", -1, 1.5, null, {}]) {
      expect(readCardRulesVersion({ objective: "O", rulesVersion })).toBe(1);
    }
    expect(readCardRulesVersion(null)).toBe(1);
  });

  it("flags an old card, and stops once the student has corrected it", () => {
    expect(cardPredatesEmptyFields({ objective: "O" }, null)).toBe(true);
    expect(cardPredatesEmptyFields({ objective: "O" }, new Date())).toBe(false);
    expect(
      cardPredatesEmptyFields(
        { objective: "O", rulesVersion: CARD_RULES_VERSION },
        null,
      ),
    ).toBe(false);
  });
});

describe("located quotes", () => {
  it("reads an old card with an empty id and quote and null locations", () => {
    const read = readSourceCard(card);

    expect(read?.findings[0]).toMatchObject({
      id: "",
      quote: "",
      pdfPage: null,
      section: null,
    });
    expect(read?.pageCount).toBeNull();
    expect(read?.printedPages).toEqual({});
  });

  it("keeps the new fields when they are well-formed", () => {
    const read = readSourceCard({
      ...card,
      pageCount: 12,
      printedPages: { f1: "345" },
      findings: [
        {
          claim: "C",
          pageRef: "p. 345",
          id: "f1",
          quote: "workload correlated with exhaustion",
          pdfPage: 4,
          section: "2.1 Results",
        },
      ],
    });

    expect(read?.findings[0]).toEqual({
      claim: "C",
      pageRef: "p. 345",
      id: "f1",
      quote: "workload correlated with exhaustion",
      pdfPage: 4,
      section: "2.1 Results",
    });
    expect(read?.pageCount).toBe(12);
    expect(read?.printedPages).toEqual({ f1: "345" });
  });

  it("reads a badly typed location as null, never throwing", () => {
    const read = readSourceCard({
      ...card,
      pageCount: "12",
      printedPages: { f1: 3, f2: "7" },
      findings: [
        { claim: "C", pdfPage: "4", section: 9, id: 5, quote: {} },
        { claim: "D", pdfPage: 0 },
        { claim: "E", pdfPage: 2.5 },
      ],
    });

    expect(read?.findings[0]).toMatchObject({
      id: "",
      quote: "",
      pdfPage: null,
      section: null,
    });
    expect(read?.findings[1].pdfPage).toBeNull();
    expect(read?.findings[2].pdfPage).toBeNull();
    expect(read?.pageCount).toBeNull();
    expect(read?.printedPages).toEqual({ f2: "7" });
    expect(() => readSourceCard({ ...card, printedPages: [1] })).not.toThrow();
  });
});

describe("the filler warning is tied to the rules that fixed it", () => {
  it("does not warn on a v2 card when the current version is later", () => {
    expect(EMPTY_FIELDS_RULES_VERSION).toBe(2);
    expect(CARD_RULES_VERSION).toBeGreaterThanOrEqual(3);
    expect(cardPredatesEmptyFields({ objective: "O", rulesVersion: 2 }, null)).toBe(false);
    expect(cardPredatesEmptyFields({ objective: "O", rulesVersion: 1 }, null)).toBe(true);
    expect(cardPredatesEmptyFields({ objective: "O" }, null)).toBe(true);
  });
});

describe("merging a student's edit with the stored card", () => {
  const stored = {
    objective: "O",
    rulesVersion: 2,
    pageCount: 12,
    printedPages: { a: "345", b: "346" },
    findings: [
      { claim: "A", pageRef: "", id: "a", quote: "quote a words here", pdfPage: 3, section: null },
      { claim: "B", pageRef: "", id: "b", quote: "quote b words here", pdfPage: 4, section: "Results" },
    ],
  };
  const ids = () => {
    let n = 0;
    return () => `new-${++n}`;
  };
  // As today's editor sends them: `typedPage` is always there.
  const edited = (findings: object[]) =>
    readSourceCard({ objective: "O2", findings: findings.map((entry) => ({ typedPage: null, ...entry })) })!;

  it("takes id, quote, pdfPage and section only from the stored finding", () => {
    const merged = mergeEditedCard(
      stored,
      edited([{ claim: "A2", pageRef: "p. 1", id: "a", quote: "x", pdfPage: 99, section: "Evil" }]),
      null,
      ids(),
    );

    expect(merged.findings).toEqual([
      // The page is the stored one: a client's pageRef is not taken.
      { claim: "A2", pageRef: "", typedPage: null, id: "a", quote: "quote a words here", pdfPage: 3, section: null },
    ]);
  });

  it("gives an unknown id a fresh id and no location", () => {
    const merged = mergeEditedCard(
      stored,
      edited([{ claim: "N", id: "zzz", quote: "x", pdfPage: 7, section: "S" }]),
      null,
      ids(),
    );

    expect(merged.findings[0]).toMatchObject({ id: "new-1", quote: "", pdfPage: null, section: null });
  });

  it("gives a finding with no id a fresh id, and a duplicated id only once", () => {
    const merged = mergeEditedCard(
      stored,
      edited([{ claim: "A" }, { claim: "A copy", id: "a" }, { claim: "A again", id: "a" }]),
      null,
      ids(),
    );

    expect(merged.findings.map((f) => f.id)).toEqual(["new-1", "a", "new-2"]);
    expect(merged.findings[2]).toMatchObject({ quote: "", pdfPage: null });
  });

  it("keeps each id with its own location when findings are reordered", () => {
    const merged = mergeEditedCard(
      stored,
      edited([{ claim: "B", id: "b" }, { claim: "A", id: "a" }]),
      null,
      ids(),
    );

    expect(merged.findings.map((f) => [f.id, f.pdfPage])).toEqual([["b", 4], ["a", 3]]);
  });

  it("drops printed pages of removed ids and keeps the rest, plus pageCount", () => {
    const merged = mergeEditedCard(stored, edited([{ claim: "A", id: "a" }]), null, ids());

    expect(merged.printedPages).toEqual({ a: "345" });
    expect(merged.pageCount).toBe(12);
  });

  it("ignores pageCount and printedPages sent by the client", () => {
    const client = {
      ...edited([{ claim: "A", id: "a" }]),
      pageCount: 999,
      printedPages: { a: "1", zzz: "2" },
    };

    const merged = mergeEditedCard(stored, client, null, ids());

    expect(merged.pageCount).toBe(12);
    expect(merged.printedPages).toEqual({ a: "345" });
  });

  it("keeps the stored card's rules version rather than stamping the current one", () => {
    expect(mergeEditedCard(stored, edited([{ claim: "A" }]), null, ids()).rulesVersion).toBe(2);
    expect(mergeEditedCard({ objective: "O" }, edited([{ claim: "A" }]), null, ids()).rulesVersion).toBe(1);
  });

  it("treats a missing stored card as having no locations", () => {
    const merged = mergeEditedCard(null, edited([{ claim: "A", id: "a", pdfPage: 3 }]), null, ids());

    expect(merged.findings[0]).toMatchObject({ id: "new-1", pdfPage: null });
    expect(merged.pageCount).toBeNull();
  });
});

describe("which parts of a paper a card was written from", () => {
  // The model never decides these: the server sets them from the fit that
  // actually answered. The reader only has to survive what is stored.
  it("reads the parts in the order they were stored", () => {
    const read = readSourceCard({
      ...card,
      readParts: ["abstract", "introduction", "results"],
      skippedParts: ["literature"],
    });

    expect(read?.readParts).toEqual(["abstract", "introduction", "results"]);
    expect(read?.skippedParts).toEqual(["literature"]);
  });

  it("has none on a card from before they were stored", () => {
    const read = readSourceCard(card);

    expect(read?.readParts).toBeNull();
    expect(read?.skippedParts).toBeNull();
    expect(EMPTY_SOURCE_CARD.readParts).toBeNull();
  });

  it("drops kinds it does not know and repeats", () => {
    const read = readSourceCard({
      ...card,
      readParts: ["abstract", "poetry", 7, null, "results", "abstract"],
      skippedParts: ["literature", "literature", {}, "appendix"],
    });

    expect(read?.readParts).toEqual(["abstract", "results"]);
    expect(read?.skippedParts).toEqual(["literature"]);
  });

  it("treats anything but a non-empty list of kinds as not recorded", () => {
    for (const readParts of ["results", {}, 3, [], ["poetry"], [1, null]]) {
      expect(() => readSourceCard({ ...card, readParts, skippedParts: ["methods"] })).not.toThrow();
      const read = readSourceCard({ ...card, readParts, skippedParts: ["methods"] });

      expect(read?.readParts).toBeNull();
      // Skipped parts mean nothing without what was read.
      expect(read?.skippedParts).toBeNull();
    }
  });

  it("reads a missing or junk skipped list as nothing skipped, when parts were read", () => {
    expect(readSourceCard({ ...card, readParts: ["results"] })?.skippedParts).toEqual([]);
    expect(
      readSourceCard({ ...card, readParts: ["results"], skippedParts: "methods" })?.skippedParts,
    ).toEqual([]);
  });
});

describe("an edit keeps what the card read", () => {
  // cardPartialRead survives an edit, so the explanation of it has to as well.
  const stored = {
    objective: "O",
    rulesVersion: 3,
    readParts: ["abstract", "results"],
    skippedParts: ["literature"],
    findings: [{ claim: "A", id: "a" }],
  };
  const ids = () => "new";
  const edit = () =>
    readSourceCard({ objective: "O2", findings: [{ claim: "A", id: "a" }] })!;

  it("keeps the stored card's parts", () => {
    const merged = mergeEditedCard(stored, edit(), null, ids);

    expect(merged.readParts).toEqual(["abstract", "results"]);
    expect(merged.skippedParts).toEqual(["literature"]);
  });

  it("ignores parts sent by the client", () => {
    const client = { ...edit(), readParts: ["discussion"], skippedParts: [] };

    const merged = mergeEditedCard(stored, client as never, null, ids);

    expect(merged.readParts).toEqual(["abstract", "results"]);
    expect(merged.skippedParts).toEqual(["literature"]);
  });

  it("gives none to a card that was stored without them", () => {
    const merged = mergeEditedCard(
      { objective: "O" },
      { ...edit(), readParts: ["results"] } as never,
      null,
      ids,
    );

    expect(merged.readParts).toBeNull();
    expect(merged.skippedParts).toBeNull();
  });
});
