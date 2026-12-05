import { describe, expect, it } from "vitest";
import { getTemplateSlots } from "@/src/features/research/domain/templates";
import {
  OPENING_PART,
  OPENING_SHARE,
  TEMPLATE_PARTS,
  chapterMenu,
  menuParts,
  missingFindingsParts,
  splitChapterTarget,
  startingParts,
  themeParts,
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

describe("splitting a chapter's target over its parts (piece 2b)", () => {
  const sum = (m: Map<string, number | null>) => [...m.values()].reduce<number>((t, v) => t + (v ?? 0), 0);

  it("gives a lone Opening the whole target, and 10% once other parts exist", () => {
    expect(OPENING_SHARE).toBe(0.1);
    expect([...splitChapterTarget(2000, [{ id: "o", slot: "opening", templateShare: null }]).values()]).toEqual([2000]);
    const m = splitChapterTarget(2000, [{ id: "o", slot: "opening", templateShare: null },
      { id: "a", slot: "background", templateShare: 0.5 }, { id: "b", slot: "significance", templateShare: 0.5 }]);
    expect(m.get("o")).toBe(200); expect(m.get("a")).toBe(900); expect(m.get("b")).toBe(900);
  });

  it("re-normalises the template shares of the parts that exist", () => {
    const m = splitChapterTarget(1000, [{ id: "a", slot: "background", templateShare: 0.2 }, { id: "b", slot: "x", templateShare: 0.6 }]);

    expect(m.get("a")).toBe(250);
    expect(m.get("b")).toBe(750);
  });

  it("gives a custom part the mean share of the others", () => {
    const m = splitChapterTarget(1000, [
      { id: "a", slot: "background", templateShare: 0.2 }, { id: "b", slot: "x", templateShare: 0.4 },
      { id: "c", slot: "custom-local", templateShare: null },
    ]);

    expect(m.get("c")).toBe(m.get("c")); // defined
    expect(m.get("a")).toBe(222);
    expect(m.get("b")).toBe(444);
    expect(m.get("c")).toBe(333);
  });

  it("splits evenly when no part has a template share", () => {
    const m = splitChapterTarget(900, [{ id: "o", slot: "opening", templateShare: null },
      { id: "a", slot: "custom-a", templateShare: null }, { id: "b", slot: "custom-b", templateShare: null }]);

    expect(m.get("o")).toBe(90);
    expect(m.get("a")).toBe(405);
    expect(m.get("b")).toBe(405);
  });

  it("sums to the chapter's target within 1 word per part", () => {
    const parts = [{ id: "o", slot: "opening", templateShare: null },
      ...[0.13, 0.17, 0.11, 0.29, 0.07, 0.23].map((share, i) => ({ id: "p" + i, slot: "s" + i, templateShare: share }))];
    for (const target of [997, 1234, 2003, 7]) {
      expect(Math.abs(sum(splitChapterTarget(target, parts)) - target)).toBeLessThanOrEqual(parts.length);
    }
  });

  it("leaves every part without a target when the chapter has none", () => {
    expect([...splitChapterTarget(null, [{ id: "a", slot: "background", templateShare: 0.5 }]).values()]).toEqual([null]);
  });
});

describe("theme and findings parts (piece 2b)", () => {
  it("makes one part per theme with a stable theme- slot, deduped and capped", () => {
    expect(themeParts(["Sleep and attention", "  Parental mediation ", "sleep AND attention", ""])).toEqual([
      { slot: "theme-sleep-and-attention", title: "Sleep and attention" },
      { slot: "theme-parental-mediation", title: "Parental mediation" },
    ]);
    const long = themeParts(["A very long theme name that keeps going well past forty characters"])[0];
    expect(long.slot.length).toBeLessThanOrEqual("theme-".length + 40);
    expect(long.slot.startsWith("theme-a-very-long")).toBe(true);
    expect(long.slot.endsWith("-")).toBe(false);
  });

  it("gives a theme with no Latin letters a slot all the same", () => {
    const [part] = themeParts(["睡眠"]);

    expect(part.slot).toMatch(/^theme-[a-z0-9]+$/);
    expect(themeParts(["睡眠"])[0].slot).toBe(part.slot);
  });

  it("adds Findings parts only for questions not already there, numbering after the highest slot", () => {
    const existing = [
      { slot: "findings-1", title: "Findings: Is A related to B?" },
      { slot: "findings-3", title: "Findings: Does C differ?" },
    ];

    expect(missingFindingsParts(["Is A related to B?", " Does C   differ? ", "Why does D happen?"], existing))
      .toEqual([{ slot: "findings-4", title: "Findings: Why does D happen?" }]);
    expect(missingFindingsParts(["Is A related to B?"], existing)).toEqual([]);
    expect(missingFindingsParts(["Q1?", "Q2?"], [{ slot: "findings", title: "Findings" }]))
      .toEqual([{ slot: "findings-1", title: "Findings: Q1?" }, { slot: "findings-2", title: "Findings: Q2?" }]);
    expect(missingFindingsParts([" ", ""], [])).toEqual([]);
  });

  it("offers Refresh from Synthesis on the literature chapter and Refresh from questions on Results, only when something is new", () => {
    const context = { hasHypothesis: false, subQuestions: ["Q1?"], themeNames: ["Sleep"] };

    expect(chapterMenu("FIVE_CHAPTER", "rrl", [{ slot: "themes", title: "Themes" }], context).refresh)
      .toEqual({ kind: "synthesis", adds: 1 });
    expect(chapterMenu("FIVE_CHAPTER", "rrl", [{ slot: "theme-sleep", title: "Sleep, renamed" }], context).refresh).toBeNull();
    expect(chapterMenu("FIVE_CHAPTER", "results", [{ slot: "findings", title: "Findings" }], context).refresh)
      .toEqual({ kind: "questions", adds: 1 });
    expect(chapterMenu("FIVE_CHAPTER", "results", [{ slot: "findings-1", title: "Findings: Q1?" }], context).refresh).toBeNull();
    expect(chapterMenu("FIVE_CHAPTER", "introduction", [], context).refresh).toBeNull();
    expect(chapterMenu("FIVE_CHAPTER", "rrl", [], { hasHypothesis: false, subQuestions: [] }).refresh).toBeNull();
  });
});

