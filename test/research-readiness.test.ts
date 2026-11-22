import { describe, expect, it } from "vitest";
import { buildReadinessReport } from "@/src/features/research/domain/readiness";

type Input = Parameters<typeof buildReadinessReport>[0];
type Section = Input["sections"][number];

function section(values: Partial<Section> = {}): Section {
  return {
    id: "methods",
    title: "Methods",
    brief: null,
    wordTarget: null,
    sourceIds: [],
    studentContent: "",
    ...values,
  };
}

function check(values: Partial<Input> = {}) {
  return buildReadinessReport({
    researchQuestion: null,
    subQuestions: null,
    sources: [],
    sections: [],
    ...values,
  });
}

describe("buildReadinessReport", () => {
  it("returns a structural report for an empty project", () => {
    expect(check()).toEqual({
      mode: "structure-only",
      missingResearchQuestion: true,
      sections: [],
      unassignedSourceIds: [],
      uncitedSourceIds: null,
      subQuestions: [],
    });
  });

  it("keeps writing-dependent checks unavailable for whitespace or citation-only drafts", () => {
    const report = check({
      researchQuestion: "  ",
      subQuestions: [{ question: "Does parental guidance matter?" }],
      sources: [
        { id: "s1", state: "READ" },
        { id: "s2", state: "TO_READ" },
        { id: "omitted", state: "EXCLUDED" },
      ],
      sections: [
        section({ studentContent: " – [@s1] [S2] • ", sourceIds: ["s1"], wordTarget: 300 }),
        section({ id: "results", title: "Results", studentContent: "\n  " }),
      ],
    });

    expect(report.mode).toBe("structure-only");
    expect(report.missingResearchQuestion).toBe(true);
    expect(report.sections[0]).toEqual({
      sectionId: "methods",
      title: "Methods",
      wordCount: 0,
      wordTarget: 300,
      hasBrief: false,
      briefTerms: "not-checked",
      assignedSourceIds: ["s1"],
      citedSourceIds: ["s1"],
      unresolvedCitations: ["S2"],
    });
    expect(report.sections[1].wordCount).toBe(0);
    expect(report.unassignedSourceIds).toEqual(["s2"]);
    expect(report.uncitedSourceIds).toBeNull();
    expect(report.subQuestions).toEqual([
      { question: "Does parental guidance matter?", sectionIdsWithMatchingTerms: null },
    ]);
  });

  it("bases readiness on the student column when AI prose is saved separately", () => {
    const aiOnly = { ...section(), aiContent: "Parental guidance influenced attendance [@s1]." };
    const report = check({
      sections: [aiOnly],
      sources: [{ id: "s1", state: "READ" }],
      subQuestions: [{ question: "How does parental guidance influence attendance?" }],
    });

    expect(report.mode).toBe("structure-only");
    expect(report.sections[0].wordCount).toBe(0);
    expect(report.sections[0].citedSourceIds).toEqual([]);
    expect(report.subQuestions[0].sectionIdsWithMatchingTerms).toBeNull();
  });

  it("distinguishes assignments, draft citations, and excluded sources", () => {
    const report = check({
      sources: [
        { id: "used", state: "READ" },
        { id: "planned", state: "TO_READ" },
        { id: "unassigned", state: "READING" },
        { id: "markerOnly", state: "READ" },
        { id: "omitted", state: "EXCLUDED" },
      ],
      sections: [
        section({
          studentContent: "We studied attendance [@used] [@used] [@omitted] [@foreign] [S1].",
          sourceIds: ["planned", "other-project", "planned"],
        }),
        section({ id: "discussion", studentContent: "[@markerOnly]" }),
      ],
    });

    expect(report.mode).toBe("student-draft");
    expect(report.sections[0]).toMatchObject({
      wordCount: 3,
      assignedSourceIds: ["planned"],
      citedSourceIds: ["used", "omitted"],
      unresolvedCitations: ["@foreign", "S1"],
    });
    expect(report.unassignedSourceIds).toEqual(["used", "unassigned", "markerOnly"]);
    expect(report.uncitedSourceIds).toEqual(["planned", "unassigned", "markerOnly"]);
  });

  it("checks draft word counts and exact brief terms without implying fulfillment", () => {
    const report = check({
      researchQuestion: "How does attendance change?",
      sections: [
        section({
          studentContent: "The cohort completed a survey.",
          brief: { argument: "Explain the survey design.", avoid: "Cohort recruitment" },
          wordTarget: 200,
        }),
        section({
          id: "discussion",
          title: "Discussion",
          studentContent: "Surveys were filed electronically.",
          brief: { argument: "Explain the survey design." },
        }),
        section({
          id: "appendix",
          title: "Appendix",
          studentContent: "Survey prompts.",
          brief: { purpose: "Give the survey prompts." },
        }),
      ],
    });

    expect(report.missingResearchQuestion).toBe(false);
    expect(report.sections.map(({ sectionId, wordCount, wordTarget, hasBrief, briefTerms }) => ({
      sectionId, wordCount, wordTarget, hasBrief, briefTerms,
    }))).toEqual([
      { sectionId: "methods", wordCount: 5, wordTarget: 200, hasBrief: true, briefTerms: "terms-found" },
      { sectionId: "discussion", wordCount: 4, wordTarget: null, hasBrief: true, briefTerms: "no-matching-terms" },
      { sectionId: "appendix", wordCount: 2, wordTarget: null, hasBrief: true, briefTerms: "terms-found" },
    ]);
  });

  it("uses distinctive sub-question terms and returns matching sections in order", () => {
    const report = check({
      researchQuestion: "How does screen time affect student attention?",
      subQuestions: [
        null,
        { question: "How does parental mediation affect student attention?" },
        { question: "How does attention differ across rural households?" },
        { question: "How does student attention change?" },
        { rationale: "Malformed older data" },
      ],
      sections: [
        section({ id: "methods", studentContent: "We measured screen time and student attention." }),
        section({ id: "results", studentContent: "Parental interviews were completed." }),
        section({ id: "discussion", studentContent: "The mediation findings follow." }),
      ],
    });

    expect(report.subQuestions).toEqual([
      { question: "How does parental mediation affect student attention?", sectionIdsWithMatchingTerms: ["results", "discussion"] },
      { question: "How does attention differ across rural households?", sectionIdsWithMatchingTerms: [] },
      { question: "How does student attention change?", sectionIdsWithMatchingTerms: null },
    ]);
  });

  it("matches Unicode text without treating embedded substrings or citation IDs as prose", () => {
    const report = check({
      subQuestions: [
        { question: "Quels facteurs relèvent de la scolarité?" },
        { question: "What did the parent report?" },
        { question: "What did rural households report?" },
      ],
      sources: [{ id: "rural", state: "READ" }],
      sections: [
        section({ studentContent: "La scolarite\u0301 varie. Grandparent labels were coded [@rural]." }),
      ],
    });

    expect(report.subQuestions.map((entry) => entry.sectionIdsWithMatchingTerms))
      .toEqual([["methods"], [], []]);
  });

  it("handles malformed or uncheckable briefs without making a term judgment", () => {
    const report = check({
      sections: [
        section({ studentContent: "Already written.", brief: "not an object" }),
        section({ id: "avoid", studentContent: "Already written.", brief: { avoid: "Details" } }),
        section({ id: "blank", studentContent: "", brief: { argument: "Discuss attendance." } }),
      ],
    });

    expect(report.sections.map(({ hasBrief, briefTerms }) => [hasBrief, briefTerms]))
      .toEqual([[false, "not-checked"], [true, "not-checked"], [true, "not-checked"]]);
  });
});
