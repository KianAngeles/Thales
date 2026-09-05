import { describe, expect, it } from "vitest";
import { findBareCitations } from "@/src/features/research/server/citation-validation";

// Rule 5 of docs/research/grounding-and-citations.md §8, which R1 is the first
// phase to need.
//
// At ADVICE level the coach has no sources at all, so *any* citation it
// produces is invented. The regex is the backstop for a model that ignores the
// instruction: on a hit the whole generation is rejected rather than shipped,
// because a fabricated citation is the one error a student learning the field
// cannot catch.
//
// §8 calls rule 5 "deliberately aggressive" and accepts false positives. That
// is the right trade here — the cost of a false positive is one retry, and the
// cost of a false negative is a fake reference in a thesis.

describe("author-year shapes the coach must never produce", () => {
  it.each([
    ["parenthetical", "Workload is rising (Smith, 2019)."],
    ["narrative", "Smith (2019) argues the opposite."],
    ["two authors", "This is contested (Smith & Jones, 2019)."],
    ["et al", "Recent work disagrees (Reyes et al., 2021)."],
    ["no comma", "As shown in (Smith 2019), the effect holds."],
    ["mid-sentence narrative", "According to Reyes (2021), burnout rose."],
    ["multiple in one line", "Both (Cruz, 2018) and (Tan, 2020) agree."],
  ])("catches a %s citation", (_label, text) => {
    expect(findBareCitations(text).length).toBeGreaterThan(0);
  });
});

describe("prose the coach is allowed to write", () => {
  it.each([
    ["a bare year", "Enrolment fell sharply in 2019 across the region."],
    ["a decade", "The literature grew through the 1990s."],
    ["a range", "Data from 2018-2021 would be needed."],
    ["a source marker", "This follows from [S1] and [S2]."],
    ["a number in parens", "Pick a sample (30 respondents) you can reach."],
    ["a plain question", "Is the population reachable in one term?"],
    ["methodology advice", "A cross-sectional design suits one term of fieldwork."],
    ["a parenthetical clause", "Narrow the scope (this is the usual fix) before piloting."],
  ])("leaves %s alone", (_label, text) => {
    expect(findBareCitations(text)).toEqual([]);
  });
});

describe("what it returns", () => {
  it("reports each distinct match, so a log line can name them", () => {
    const hits = findBareCitations("Both (Cruz, 2018) and Tan (2020) say so.");

    expect(hits).toHaveLength(2);
  });

  it("handles an empty or absent string without throwing", () => {
    expect(findBareCitations("")).toEqual([]);
    expect(findBareCitations(undefined)).toEqual([]);
    expect(findBareCitations(null)).toEqual([]);
  });

  it("scans a whole object, not just one string", () => {
    // The coach returns structured JSON, so the guard has to reach into every
    // string in it rather than only the top-level prose.
    const hits = findBareCitations({
      critique: "Fine.",
      candidates: [{ question: "Ok?", tradeOff: "As Smith (2019) notes, tricky." }],
    });

    expect(hits).toHaveLength(1);
  });
});

describe("the narrative form, which prose uses more than brackets", () => {
  it("catches an et al. citation written into a sentence", () => {
    // Found by an R2 source-card test, not by this file. The parenthesised
    // "(Reyes et al., 2021)" matched all along, so the gap was invisible
    // until a card cited in prose: the narrative pattern required a word
    // after the connector, and nothing follows "et al." before the year.
    expect(findBareCitations("Consistent with Reyes et al. (2021).")).toEqual([
      "Reyes et al. (2021)",
    ]);
  });

  it("catches the two-author narrative forms", () => {
    expect(findBareCitations("Smith & Jones (2019) report")).toHaveLength(1);
    expect(findBareCitations("Smith and Jones (2019) report")).toHaveLength(1);
  });

  it("still ignores a year that has no name attached", () => {
    expect(findBareCitations("the survey (2019 cohort)")).toEqual([]);
    expect(findBareCitations("In 2019 the team surveyed 412 teachers")).toEqual([]);
  });
});
