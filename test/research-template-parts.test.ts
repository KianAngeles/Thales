import { describe, expect, it } from "vitest";
import { getTemplateSlots } from "@/src/features/research/domain/templates";
import {
  OPENING_PART,
  TEMPLATE_PARTS,
  menuParts,
  startingParts,
} from "@/src/features/research/domain/template-parts";

// Starting parts per template (spec §2 and "Calls made during the builder
// check"): Objectives only from the Add-part menu, Hypotheses only when the
// Question phase has one, one Findings part per specific question, and word
// shares re-normalised over the parts actually created.

const none = { hasHypothesis: false, subQuestions: [] as string[] };
const TEMPLATES = ["FIVE_CHAPTER", "PROPOSAL", "IMRAD"] as const;

describe("template parts", () => {
  it("five-chapter Chapter 1 starts without Objectives, and without Hypotheses when none is filled in", () => {
    const titles = startingParts("FIVE_CHAPTER", "introduction", none).map((x) => x.title);
    expect(titles).toEqual(["Background of the Study", "Statement of the Problem", "Theoretical Framework",
      "Conceptual Framework", "Scope and Delimitations", "Significance of the Study", "Definition of Terms"]);
  });

  it("adds Hypotheses when the project has one", () => {
    const titles = startingParts("PROPOSAL", "introduction", { ...none, hasHypothesis: true }).map((x) => x.title);
    expect(titles.slice(0, 3)).toEqual(["Background of the Study", "Statement of the Problem", "Hypotheses"]);
    expect(titles).not.toContain("Objectives");
  });

  it("offers Objectives and Hypotheses in the Add-part menu", () => {
    const titles = menuParts("FIVE_CHAPTER", "introduction").map((x) => x.title);
    expect(titles).toContain("Objectives");
    expect(titles).toContain("Hypotheses");
    expect(titles).toHaveLength(9);
  });

  it("lists the spec's parts for the other chapters", () => {
    expect(startingParts("FIVE_CHAPTER", "rrl", none).map((x) => x.title)).toEqual(["Themes", "Synthesis", "Research Gap"]);
    expect(startingParts("PROPOSAL", "methodology", none).map((x) => x.title)).toEqual(["Research Design",
      "Locale of the Study", "Respondents and Sampling", "Research Instrument", "Validation of the Instrument",
      "Data Gathering Procedure", "Statistical Treatment / Data Analysis", "Ethical Considerations"]);
    expect(startingParts("FIVE_CHAPTER", "conclusion", none).map((x) => x.title)).toEqual(["Summary of Findings",
      "Conclusions", "Recommendations"]);
    expect(startingParts("IMRAD", "introduction", none).map((x) => x.title)).toEqual(["Background", "Problem and Aim"]);
    expect(startingParts("IMRAD", "methodology", none).map((x) => x.title)).toEqual(["Design", "Participants",
      "Materials", "Procedure", "Analysis"]);
    expect(startingParts("IMRAD", "discussion", none).map((x) => x.title)).toEqual(["Interpretation", "Limitations", "Future Work"]);
  });

  it("makes one Findings part per sub-question, and one 'Findings' when there are none", () => {
    const long = "How does " + "a very long question ".repeat(6) + "end?";
    const parts = startingParts("FIVE_CHAPTER", "results", { hasHypothesis: false, subQuestions: ["Is A related to B?", long] });
    expect(parts.map((x) => x.title)[0]).toBe("Findings: Is A related to B?");
    expect(parts[1].title.length).toBeLessThanOrEqual(80);
    expect(parts[1].title.startsWith("Findings: How does a very long")).toBe(true);
    expect(parts[1].title.endsWith("…")).toBe(true);
    expect(new Set(parts.map((x) => x.slot)).size).toBe(2);

    expect(startingParts("IMRAD", "results", none)).toEqual([{ slot: "findings", title: "Findings", wordShare: 1 }]);
  });

  it("ignores blank sub-questions", () => {
    expect(startingParts("FIVE_CHAPTER", "results", { hasHypothesis: false, subQuestions: ["  ", ""] }).map((x) => x.title))
      .toEqual(["Findings"]);
  });

  it("re-normalises wordShare to sum to 1 over the parts created", () => {
    for (const t of TEMPLATES) for (const slot of Object.keys(TEMPLATE_PARTS[t])) {
      for (const project of [none, { hasHypothesis: true, subQuestions: ["q1", "q2", "q3"] }]) {
        const sum = startingParts(t, slot, project).reduce((a, x) => a + x.wordShare, 0);
        expect(sum, t + " " + slot).toBeCloseTo(1, 6);
      }
    }
  });

  it("writes each chapter's list to sum to 1 before re-normalisation", () => {
    for (const t of TEMPLATES) for (const [slot, parts] of Object.entries(TEMPLATE_PARTS[t])) {
      expect(parts.reduce((a, x) => a + x.wordShare, 0), t + " " + slot).toBeCloseTo(1, 6);
    }
  });

  it("has a part list for every chapter slot of every template", () => {
    for (const t of TEMPLATES) {
      expect(Object.keys(TEMPLATE_PARTS[t]).sort()).toEqual(getTemplateSlots(t).map((s) => s.slot).sort());
    }
  });

  it("gives every part a unique slot, a one-sentence purpose and avoid, and never the opening's slot", () => {
    for (const t of TEMPLATES) for (const parts of Object.values(TEMPLATE_PARTS[t])) {
      expect(new Set(parts.map((x) => x.slot)).size).toBe(parts.length);
      for (const part of parts) {
        expect(part.slot).not.toBe(OPENING_PART.slot);
        expect(part.slot).toMatch(/^[a-z0-9-]+$/);
        for (const text of [part.purpose, part.avoid]) {
          expect(text.trim().length).toBeGreaterThan(20);
          expect(text.trim().endsWith(".")).toBe(true);
          expect(text.slice(0, -1)).not.toMatch(/\.\s/);
        }
      }
    }
  });

  it("has no parts for an unknown chapter slot", () => {
    expect(startingParts("FIVE_CHAPTER", "custom-appendix-x", none)).toEqual([]);
    expect(menuParts("FIVE_CHAPTER", "custom-appendix-x")).toEqual([]);
    expect(OPENING_PART).toEqual({ slot: "opening", title: "Chapter opening" });
  });
});
