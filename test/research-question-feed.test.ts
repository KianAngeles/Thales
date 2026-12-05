import { describe, expect, it } from "vitest";
import { questionLines } from "@/src/features/research/domain/question-feed";
import { EMPTY_QUESTION_FIELDS, type QuestionFields } from "@/src/features/research/domain/project-fields";

// What a part is told from the project's Question phase (research piece 2b;
// spec §2 "Question phase feed"). Statement of the Problem, Objectives,
// Hypotheses, Scope and Delimitations and the Conceptual Framework read the
// student's own answers; a missing answer is named so Coach can point at the
// gap and Structure/Draft use a bracketed placeholder instead of inventing one.

function fields(overrides: {
  subQuestions?: string[];
  scope?: Partial<QuestionFields["scope"]>;
  variables?: Partial<QuestionFields["variables"]>;
  hypotheses?: Partial<QuestionFields["hypotheses"]>;
}): QuestionFields {
  return {
    subQuestions: (overrides.subQuestions ?? []).map((question) => ({ question, rationale: "" })),
    scope: { ...EMPTY_QUESTION_FIELDS.scope, ...overrides.scope },
    variables: { ...EMPTY_QUESTION_FIELDS.variables, ...overrides.variables },
    hypotheses: { ...EMPTY_QUESTION_FIELDS.hypotheses, ...overrides.hypotheses },
  };
}

describe("questionLines", () => {
  it("feeds the specific questions to the Statement of the Problem", () => {
    expect(questionLines("problem-statement", fields({ subQuestions: ["How long?", "How often?"] })))
      .toEqual(["The student's specific questions (from their Question phase): 1. How long? 2. How often?"]);
  });

  it("feeds the specific questions to Objectives too", () => {
    expect(questionLines("objectives", fields({ subQuestions: ["How long?"] })))
      .toEqual(["The student's specific questions (from their Question phase): 1. How long?"]);
  });

  it("names missing specific questions", () => {
    expect(questionLines("problem-statement", fields({}))).toEqual(["Their Question phase has no specific questions yet."]);
  });

  it("feeds the hypotheses, and names them missing", () => {
    expect(questionLines("hypotheses", fields({ hypotheses: { nullHypothesis: "No link.", alternativeHypothesis: "A link." } })))
      .toEqual(["Their hypotheses: Null: No link. Alternative: A link."]);
    expect(questionLines("hypotheses", fields({ hypotheses: { nullHypothesis: "No link." } })))
      .toEqual(["Their hypotheses: Null: No link."]);
    expect(questionLines("hypotheses", fields({}))).toEqual(["Their Question phase has no hypotheses yet."]);
  });

  it("feeds the scope and delimitations", () => {
    expect(questionLines("scope-delimitations", fields({ scope: { inScope: ["Grade 10", "One school"], delimitations: ["No teachers"] } })))
      .toEqual(["Their scope: Grade 10; One school; delimitations: No teachers."]);
  });

  it("names a missing delimitation instead of inventing one", () => {
    const lines = questionLines("scope-delimitations", fields({ scope: { inScope: ["Grade 10"], delimitations: [] } }));

    expect(lines).toContain("Their scope: Grade 10.");
    expect(lines).toContain("Their Question phase has no delimitations yet.");
  });

  it("feeds the variables to the Conceptual Framework, and names them missing", () => {
    expect(questionLines("conceptual-framework", fields({ variables: { independent: ["Screen time"], dependent: ["Attention"], mediating: [] } })))
      .toEqual(["Their variables: independent: Screen time; dependent: Attention."]);
    expect(questionLines("conceptual-framework", fields({ variables: { independent: ["A", "B"], dependent: ["C"], mediating: ["Sleep"] } })))
      .toEqual(["Their variables: independent: A, B; dependent: C; mediating: Sleep."]);
    expect(questionLines("conceptual-framework", fields({}))).toEqual(["Their Question phase has no variables yet."]);
  });

  it("gives no question lines to Background, an opening, or a custom part", () => {
    const full = fields({ subQuestions: ["Q?"], hypotheses: { nullHypothesis: "N." }, scope: { inScope: ["S"] }, variables: { independent: ["I"] } });
    for (const slot of ["background", "opening", "custom-x", "significance"]) expect(questionLines(slot, full)).toEqual([]);
  });
});
