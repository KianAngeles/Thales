import { describe, expect, it } from "vitest";
import {
  BENEFICIARY_SUGGESTIONS,
  PART_FORMATS,
  formatsFor,
  isPartFormat,
  readFormatOptions,
  resolveFormat,
} from "@/src/features/research/domain/part-formats";
import { TEMPLATE_PARTS } from "@/src/features/research/domain/template-parts";

// The format catalogue (research piece 2b, spec §2 "Formats"). A pure table:
// which parts come in more than one shape, the default first.

describe("the format catalogue", () => {
  it("gives Significance two formats with Per beneficiary first", () => {
    expect(formatsFor("significance").map((f) => f.key)).toEqual(["per-beneficiary", "paragraphs"]);
    expect(formatsFor("significance")[0].needsBeneficiaries).toBe(true);
  });

  it("lists the spec's formats for every part that has them, default first", () => {
    const keys = (slot: string) => formatsFor(slot).map((f) => f.key);
    expect(keys("background")).toEqual(["funnel", "problem-first"]);
    expect(keys("problem-statement")).toEqual(["general-specific", "specific-only"]);
    expect(keys("objectives")).toEqual(["general-specific"]);
    expect(keys("hypotheses")).toEqual(["null-alternative", "null-only"]);
    expect(keys("theoretical-framework")).toEqual(["single-theory", "multiple-theories"]);
    expect(keys("conceptual-framework")).toEqual(["ipo", "variables"]);
    expect(keys("scope-delimitations")).toEqual(["two-lists", "paragraphs"]);
    expect(keys("definition-of-terms")).toEqual(["both", "operational", "conceptual"]);
    expect(keys("themes")).toEqual(["thematic", "foreign-local", "chronological"]);
    expect(keys("respondents-sampling")).toEqual(["table-text", "text-only"]);
    expect(keys("participants")).toEqual(["table-text", "text-only"]);
    expect(keys("data-analysis")).toEqual(["per-question", "tool-list"]);
    expect(keys("analysis")).toEqual(["per-question", "tool-list"]);
  });

  it("has no formats for an opening, a custom part, or Locale", () => {
    for (const slot of ["opening", "custom-my-part-ab12", "locale"]) expect(formatsFor(slot)).toEqual([]);
  });

  it("maps theme parts to the RRL formats", () => {
    expect(formatsFor("theme-screen-time-and-sleep").map((f) => f.key)).toEqual(["thematic", "foreign-local", "chronological"]);
  });

  it("only names slots a template actually has (or theme parts)", () => {
    const slots = new Set(
      Object.values(TEMPLATE_PARTS).flatMap((chapters) => Object.values(chapters).flat().map((part) => part.slot)),
    );
    for (const slot of Object.keys(PART_FORMATS)) expect(slots.has(slot)).toBe(true);
  });

  it("gives every format a label, a description and a one-sentence instruction, with unique keys per part", () => {
    for (const formats of Object.values(PART_FORMATS)) {
      expect(new Set(formats.map((f) => f.key)).size).toBe(formats.length);
      for (const format of formats) {
        expect(format.label.trim()).not.toBe("");
        expect(format.description.trim()).not.toBe("");
        expect(format.instruction).toMatch(/^[A-Z].*\.$/);
      }
    }
  });

  it("marks only the Conceptual Framework formats as diagrams", () => {
    for (const [slot, formats] of Object.entries(PART_FORMATS)) {
      for (const format of formats) {
        if (format.diagram) expect(slot).toBe("conceptual-framework");
      }
    }
    expect(formatsFor("conceptual-framework").map((f) => f.diagram)).toEqual(["ipo", "variables"]);
  });
});

describe("reading a stored format", () => {
  it("reads a missing, foreign or garbage stored format as the default", () => {
    expect(resolveFormat("background", null)?.key).toBe("funnel");
    expect(resolveFormat("background", "per-beneficiary")?.key).toBe("funnel");
    expect(resolveFormat("background", "  ")?.key).toBe("funnel");
    expect(resolveFormat("background", "problem-first")?.key).toBe("problem-first");
    expect(resolveFormat("locale", "funnel")).toBeNull();
    expect(resolveFormat("opening", null)).toBeNull();
  });

  it("reads format options defensively", () => {
    expect(readFormatOptions({ beneficiaries: [" Students ", "Students", 3, "x".repeat(80)] }).beneficiaries).toEqual(["Students"]);
    expect(readFormatOptions("nope")).toEqual({ beneficiaries: [] });
    expect(readFormatOptions(null)).toEqual({ beneficiaries: [] });
    expect(readFormatOptions({ beneficiaries: "Students" })).toEqual({ beneficiaries: [] });
    expect(readFormatOptions({ beneficiaries: Array.from({ length: 12 }, (_, i) => "Group " + i) }).beneficiaries).toHaveLength(8);
    // The same group in another case is the same group.
    expect(readFormatOptions({ beneficiaries: ["Teachers", "teachers"] }).beneficiaries).toEqual(["Teachers"]);
  });

  it("suggests the common beneficiaries", () => {
    expect(BENEFICIARY_SUGGESTIONS).toEqual(["Students", "Teachers", "Parents", "School administrators", "Future researchers"]);
  });
});

describe("isPartFormat", () => {
  it("is true only for one of the slot's own formats", () => {
    expect(isPartFormat("significance", "paragraphs")).toBe(true);
    expect(isPartFormat("theme-sleep", "chronological")).toBe(true);
    expect(isPartFormat("significance", "funnel")).toBe(false);
    expect(isPartFormat("custom-part", "paragraphs")).toBe(false);
    expect(isPartFormat("significance", "")).toBe(false);
    expect(isPartFormat("significance", null)).toBe(false);
    expect(isPartFormat("significance", undefined)).toBe(false);
  });
});
