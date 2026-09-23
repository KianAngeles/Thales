import { describe, expect, it } from "vitest";

// The ADVICE-level boundary between advising a student and deciding for them.
//
// `testing.md` §6b is the write-up: this is the one integrity property in R4
// that the type system could not see and the validator did not check, because
// the two sides are the same type, both parse, and neither cites. The R4
// manual pass caught it only because a human read two runs side by side
// (issue #107).
//
// **The fixtures below are the real output from those two runs**, copied from
// the issue. They are the only ground truth anyone has for this boundary, and
// per §3a the check has to be proved on both directions — firing on Run 1 and
// staying silent on Run 2. A check that only ever fires is worse than none: it
// drops correct advice and teaches everyone to ignore it.

import {
  decidingPhrases,
  guidancePointViolations,
  isDecisionQuestion,
} from "@/src/features/research/domain/advice-mood";

/** Issue #107, Run 1 — wrong. Decides the student's methodology for them. */
const RUN_1 = {
  design: "The study design will be correlational, examining the relationship between screen time and attention scores.",
  sampling: "A convenience sampling method will be employed, drawing participants from three partner schools.",
  analysis: "Pearson correlation coefficients will be calculated to test the strength of the association.",
};

/** Issue #107, Run 2 — right. Names the decision and leaves it with them. */
const RUN_2 = {
  design: "Choose a research design (e.g., cross-sectional, correlational) that matches whether your question asks about association or change over time.",
  sampling: "Select a sampling method, and be ready to say what it costs you in generalisability.",
  analysis: "Outline the statistical methods that fit your variables' measurement level.",
};

describe("decidingPhrases — issue #107's two runs", () => {
  it("rejects every field of Run 1", () => {
    for (const [field, text] of Object.entries(RUN_1)) {
      expect(decidingPhrases(text), `${field} should be rejected`).not.toEqual(
        [],
      );
    }
  });

  it("accepts every field of Run 2", () => {
    for (const [field, text] of Object.entries(RUN_2)) {
      expect(decidingPhrases(text), `${field} should be accepted`).toEqual([]);
    }
  });
});

describe("decidingPhrases — the rule, not the fixture", () => {
  // Two independent signals have to agree before anything is rejected: the
  // text commits to a choice, AND it does not address the student. Either one
  // alone produces false positives on ordinary advice, which is the failure
  // direction §6b says costs more than a miss.

  it("keeps advice that mentions a future outcome but addresses the student", () => {
    expect(
      decidingPhrases(
        "Consider whether your instrument will be valid across both age groups.",
      ),
    ).toEqual([]);
  });

  it("keeps an imperative that happens to contain commitment language", () => {
    expect(
      decidingPhrases("Decide early whether attrition will be a problem."),
    ).toEqual([]);
  });

  it("rejects a passive commitment with no second person anywhere", () => {
    expect(
      decidingPhrases("A pilot test will be conducted before distribution."),
    ).not.toEqual([]);
  });

  it("rejects the past-tense report voice", () => {
    expect(
      decidingPhrases("A stratified sample was drawn from each year level."),
    ).not.toEqual([]);
  });

  it("says nothing about empty text", () => {
    expect(decidingPhrases("")).toEqual([]);
    expect(decidingPhrases("   ")).toEqual([]);
  });

  it("names the phrase it objected to, so a log says why", () => {
    const found = decidingPhrases(
      "The sampling frame will be the enrolment list.",
    );

    expect(found.join(" ").toLowerCase()).toContain("will be");
  });
});

describe("isDecisionQuestion", () => {
  // The format contract. A question cannot state a decision as already made,
  // so this is the part of the boundary that is enforced rather than detected.

  it("accepts a question", () => {
    expect(
      isDecisionQuestion(
        "Which design can answer a question about association without implying cause?",
      ),
    ).toBe(true);
  });

  it("rejects a declarative, however advisory it sounds", () => {
    expect(isDecisionQuestion("Choose a correlational design.")).toBe(false);
  });

  it("rejects empty text", () => {
    expect(isDecisionQuestion("")).toBe(false);
  });
});

describe("guidancePointViolations", () => {
  const good = {
    decision:
      "Which sampling method can you defend given who you can actually reach?",
    considerations: [
      "Convenience sampling is often the honest answer for a student thesis.",
      "Say what it costs you rather than claiming a representativeness you do not have.",
    ],
    justifyAgainst: "A reader asking why these respondents and not others.",
  };

  it("passes a point that names the decision and leaves it open", () => {
    expect(guidancePointViolations(good, "sampling")).toEqual([]);
  });

  it("fails a point whose decision is not a question", () => {
    const violations = guidancePointViolations(
      { ...good, decision: "Use convenience sampling." },
      "sampling",
    );

    expect(violations).not.toEqual([]);
    expect(violations[0]?.field).toBe("sampling.decision");
  });

  it("fails a point that decides inside a consideration", () => {
    const violations = guidancePointViolations(
      {
        ...good,
        considerations: [
          "A convenience sampling method will be employed, drawing participants from three partner schools.",
        ],
      },
      "sampling",
    );

    expect(violations).not.toEqual([]);
    expect(violations[0]?.field).toBe("sampling.considerations");
  });

  it("fails a point that decides inside justifyAgainst", () => {
    const violations = guidancePointViolations(
      {
        ...good,
        justifyAgainst: "Pearson correlation coefficients will be calculated.",
      },
      "sampling",
    );

    expect(violations[0]?.field).toBe("sampling.justifyAgainst");
  });
});

describe("decidingPhrases — a second person is not by itself an address", () => {
  // #112 review, P1. The rescue originally fired on any sentence containing
  // "you" or "your", so a decided statement escaped it by owning its subject:
  // "Your study will use convenience sampling" is #107's Run 1 with a
  // possessive bolted to the front, and it was being stored.
  //
  // The signal was never the pronoun. It is whether the sentence is addressed
  // to the student, and a sentence whose committed subject *is* the student's
  // study is talking about them, not to them.

  it("rejects a commitment whose own subject is the student's study", () => {
    expect(
      decidingPhrases("Your study will use convenience sampling."),
    ).not.toEqual([]);
    expect(
      decidingPhrases("Your sample will be drawn from one campus."),
    ).not.toEqual([]);
    expect(decidingPhrases("Your design will be correlational.")).not.toEqual(
      [],
    );
  });

  it("keeps advice where the second person is not what was committed", () => {
    // The imperative opener still rescues, and it is checked first: the
    // subject of "will be" here is "your instrument", but the sentence opens
    // by telling the student to do something, which is what mood means.
    expect(
      decidingPhrases(
        "Consider whether your instrument will be valid across both age groups.",
      ),
    ).toEqual([]);
    expect(
      decidingPhrases(
        "Weigh what a convenience sample will be worth to a reader who asks about generalisability.",
      ),
    ).toEqual([]);
  });

  it("keeps advice where the student is addressed in another clause", () => {
    expect(
      decidingPhrases(
        "Whether the design will be correlational depends on what you can actually measure.",
      ),
    ).toEqual([]);
  });
});

describe("decidingPhrases — interrogative mood", () => {
  // #112 review, P2. Layer 1's own reasoning, applied to layer 2: a question
  // cannot state a decision as already made. A question that happened to
  // contain "will be" was being charged a second metered call and then dropped
  // for asking — the exact false positive §6b says costs more than a miss.

  it("keeps a question that contains commitment language", () => {
    expect(
      decidingPhrases(
        "Which sampling method will be defensible given the population?",
      ),
    ).toEqual([]);
    expect(decidingPhrases("Will the sample be stratified?")).toEqual([]);
  });

  it("still rejects a declarative sitting beside a question", () => {
    // Sentence by sentence, so the question does not launder the statement
    // after it.
    expect(
      decidingPhrases(
        "Which design fits? A convenience sample will be drawn from three schools.",
      ),
    ).not.toEqual([]);
  });
});
