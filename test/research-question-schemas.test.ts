import { describe, expect, it } from "vitest";
import {
  MAX_SUB_QUESTIONS,
  RESEARCH_QUESTION_MAX_LENGTH,
  RESEARCH_TOPIC_MAX_LENGTH,
} from "@/src/features/research/domain/limits";
import {
  MAX_QUESTION_CANDIDATES,
  MIN_QUESTION_CANDIDATES,
  parseCoachResponse,
  readSavedQuestion,
  saveQuestionSchema,
  topicSchema,
} from "@/src/features/research/domain/question";

// Two boundaries, both of which take input nobody trusts: the save form (a
// Server Action is reachable by direct POST) and the model's JSON (which is
// whatever the provider felt like returning today).

describe("the topic the coach is given", () => {
  it("accepts an ordinary topic", () => {
    expect(topicSchema.safeParse("Teacher workload and burnout").success).toBe(true);
  });

  it("rejects an empty topic, since the action is disabled without one", () => {
    expect(topicSchema.safeParse("").success).toBe(false);
    expect(topicSchema.safeParse("   ").success).toBe(false);
  });

  it("caps the length so one paste cannot become the whole prompt", () => {
    expect(topicSchema.safeParse("a".repeat(RESEARCH_TOPIC_MAX_LENGTH)).success).toBe(
      true,
    );
    expect(
      topicSchema.safeParse("a".repeat(RESEARCH_TOPIC_MAX_LENGTH + 1)).success,
    ).toBe(false);
  });

  it("collapses pasted whitespace before measuring", () => {
    const parsed = topicSchema.safeParse("  Teacher   workload\n\nand burnout  ");

    expect(parsed.success && parsed.data).toBe("Teacher workload and burnout");
  });
});

describe("saving a question", () => {
  const valid = {
    researchQuestion: "How does workload relate to burnout among SHS teachers?",
    subQuestions: [{ question: "What drives workload?", rationale: "Isolates it." }],
    scope: { inScope: ["Region IV-A"], delimitations: ["Public schools only"] },
    variables: { independent: ["Workload"], dependent: ["Burnout"], mediating: [] },
    hypotheses: { nullHypothesis: "None.", alternativeHypothesis: "Some." },
  };

  it("accepts a fully filled form", () => {
    expect(saveQuestionSchema.safeParse(valid).success).toBe(true);
  });

  it("requires the research question itself", () => {
    expect(
      saveQuestionSchema.safeParse({ ...valid, researchQuestion: "  " }).success,
    ).toBe(false);
  });

  it("caps the question's length", () => {
    expect(
      saveQuestionSchema.safeParse({
        ...valid,
        researchQuestion: "a".repeat(RESEARCH_QUESTION_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it("lets everything except the question be skipped", () => {
    // §4's error states: "Question saved but no sub-questions → allowed; the
    // tab shows what is missing without blocking." Qualitative work saves no
    // hypotheses at all, so requiring them would lock those students out.
    const parsed = saveQuestionSchema.safeParse({
      researchQuestion: valid.researchQuestion,
    });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.subQuestions).toEqual([]);
    expect(parsed.success && parsed.data.hypotheses).toEqual({
      nullHypothesis: "",
      alternativeHypothesis: "",
    });
  });

  it("refuses more sub-questions than the form offers", () => {
    expect(
      saveQuestionSchema.safeParse({
        ...valid,
        subQuestions: Array.from({ length: MAX_SUB_QUESTIONS + 1 }, () => ({
          question: "One more",
          rationale: "",
        })),
      }).success,
    ).toBe(false);
  });

  it("drops a sub-question with no text rather than failing the whole save", () => {
    // An empty row in the editor is how someone leaves a field they thought
    // better of. Rejecting the save would strand the rest of their work.
    const parsed = saveQuestionSchema.safeParse({
      ...valid,
      subQuestions: [{ question: "  ", rationale: "orphan" }, valid.subQuestions[0]],
    });

    expect(parsed.success && parsed.data.subQuestions).toHaveLength(1);
  });
});

describe("reading what the model returned", () => {
  const good = {
    critique: "The topic names a population but no measurable outcome.",
    candidates: [
      { question: "Q1?", tradeOff: "Narrow but feasible.", feasibility: "STRONG" },
      { question: "Q2?", tradeOff: "Broader, harder to sample.", feasibility: "MODERATE" },
      { question: "Q3?", tradeOff: "Needs data you cannot reach.", feasibility: "WEAK" },
    ],
    warnings: ["Payroll records are unlikely to be released to a student."],
  };

  it("reads a well-formed response", () => {
    const parsed = parseCoachResponse(good);

    expect(parsed?.candidates).toHaveLength(3);
    expect(parsed?.critique).toBe(good.critique);
    expect(parsed?.warnings).toEqual(good.warnings);
  });

  it("returns null for junk, so the caller can retry", () => {
    for (const value of [null, undefined, "", "text", 42, [], {}, { critique: "" }]) {
      expect(parseCoachResponse(value)).toBeNull();
    }
  });

  it("returns null when there are too few usable candidates", () => {
    // Fewer than three is not a coach run, it is a suggestion. §4 promises
    // 3-5, and a retry is cheaper than shipping one option.
    expect(
      parseCoachResponse({ ...good, candidates: good.candidates.slice(0, 1) }),
    ).toBeNull();
  });

  it("keeps at most the maximum, discarding the overflow", () => {
    const parsed = parseCoachResponse({
      ...good,
      candidates: Array.from({ length: MAX_QUESTION_CANDIDATES + 3 }, (_, index) => ({
        question: `Q${index}?`,
        tradeOff: "t",
        feasibility: "STRONG",
      })),
    });

    expect(parsed?.candidates).toHaveLength(MAX_QUESTION_CANDIDATES);
  });

  it("drops malformed candidates but keeps the run if enough survive", () => {
    const parsed = parseCoachResponse({
      ...good,
      candidates: [...good.candidates, null, "nope", { tradeOff: "no question" }],
    });

    expect(parsed?.candidates).toHaveLength(MIN_QUESTION_CANDIDATES);
  });

  it("defaults an unrecognised feasibility flag rather than dropping the option", () => {
    const parsed = parseCoachResponse({
      ...good,
      candidates: good.candidates.map((candidate) => ({
        ...candidate,
        feasibility: "probably fine",
      })),
    });

    expect(parsed?.candidates[0].feasibility).toBe("MODERATE");
  });

  it("tolerates missing warnings", () => {
    const withoutWarnings = { ...good };
    delete (withoutWarnings as { warnings?: unknown }).warnings;

    expect(parseCoachResponse(withoutWarnings)?.warnings).toEqual([]);
  });

  it("never throws, whatever the provider sent", () => {
    for (const value of [null, [], {}, { candidates: "no" }, { candidates: [1] }]) {
      expect(() => parseCoachResponse(value)).not.toThrow();
    }
  });
});

describe("reading a saved question back", () => {
  const row = {
    researchQuestion: "How does workload relate to burnout?",
    subQuestions: [{ question: "Sub?", rationale: "Because." }],
    scope: { inScope: ["Region IV-A"], delimitations: [] },
    variables: { independent: ["Workload"], dependent: ["Burnout"], mediating: [] },
    hypotheses: { nullHypothesis: "No relation.", alternativeHypothesis: "" },
    questionEditedAt: null,
  };

  it("is null until a question exists, whatever else was written", () => {
    // The research question is the anchor: scope and variables describe a
    // question, and without one there is nothing for the tab to render them
    // against.
    expect(readSavedQuestion({ ...row, researchQuestion: null })).toBeNull();
  });

  it("reads every field through the safe readers", () => {
    const saved = readSavedQuestion(row);

    expect(saved?.researchQuestion).toBe(row.researchQuestion);
    expect(saved?.subQuestions).toEqual(row.subQuestions);
    expect(saved?.scope.inScope).toEqual(["Region IV-A"]);
    expect(saved?.variables.dependent).toEqual(["Burnout"]);
    expect(saved?.hypotheses.nullHypothesis).toBe("No relation.");
  });

  it("survives Json columns holding something else entirely", () => {
    // The four Json columns are typed `unknown` on purpose. A row written by
    // an older shape, or by hand, must render an empty section rather than
    // throw the whole tab away.
    const saved = readSavedQuestion({
      ...row,
      subQuestions: "not an array",
      scope: 42,
      variables: null,
      hypotheses: [],
    });

    expect(saved?.researchQuestion).toBe(row.researchQuestion);
    expect(saved?.subQuestions).toEqual([]);
    expect(saved?.scope).toEqual({ inScope: [], delimitations: [] });
    expect(saved?.variables.independent).toEqual([]);
    expect(saved?.hypotheses.nullHypothesis).toBe("");
  });

  it("carries the hand-edit stamp through unchanged", () => {
    const editedAt = new Date("2026-09-05T02:00:00.000Z");

    expect(readSavedQuestion({ ...row, questionEditedAt: editedAt })?.questionEditedAt).toBe(
      editedAt,
    );
  });
});
