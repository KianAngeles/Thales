import { describe, expect, it } from "vitest";
import {
  CitationStyle,
  ResearchLevel,
  ResearchPaperType,
  ResearchTemplate,
} from "@prisma/client";

import {
  CITATION_STYLE_LABELS,
  RESEARCH_LEVEL_LABELS,
  RESEARCH_PAPER_TYPE_LABELS,
  RESEARCH_TEMPLATE_LABELS,
  getProjectMeta,
} from "@/src/features/research/domain/labels";

// `Record<Enum, string>` already makes a missing member a build error. What it
// does not catch is a member mapped to an empty string, or an enum value
// leaking into the UI unspelled — so the tests are about the values, not the
// keys.

const project = {
  field: "Nursing",
  paperType: ResearchPaperType.THESIS,
  level: ResearchLevel.UNDERGRADUATE,
  template: ResearchTemplate.IMRAD,
  citationStyle: CitationStyle.APA7,
};

describe("enum labels", () => {
  const maps = [
    ["paper type", RESEARCH_PAPER_TYPE_LABELS, ResearchPaperType],
    ["level", RESEARCH_LEVEL_LABELS, ResearchLevel],
    ["template", RESEARCH_TEMPLATE_LABELS, ResearchTemplate],
    ["citation style", CITATION_STYLE_LABELS, CitationStyle],
  ] as const;

  it.each(maps)("spells every %s the schema defines", (_name, labels, enumeration) => {
    for (const member of Object.values(enumeration)) {
      const label = labels[member as keyof typeof labels];

      expect(label).toBeTruthy();
      // A label carrying an underscore is a raw enum key that was copied
      // rather than spelled — TERM_PAPER, SENIOR_HIGH, FIVE_CHAPTER. Testing
      // for that rather than for label !== member, because IEEE is genuinely
      // spelled the way the enum spells it.
      expect(label).not.toContain("_");
    }
  });

  it("writes the citation styles the way the style guides do", () => {
    expect(CITATION_STYLE_LABELS[CitationStyle.APA7]).toBe("APA 7");
    expect(RESEARCH_TEMPLATE_LABELS[ResearchTemplate.IMRAD]).toBe("IMRaD");
  });
});

describe("the project meta line", () => {
  it("reads type, level, field, template, style — in that order", () => {
    expect(getProjectMeta(project)).toEqual([
      "Thesis",
      "Undergraduate",
      "Nursing",
      "IMRaD",
      "APA 7",
    ]);
  });

  it("drops the field when none was given", () => {
    // Nullable column: absent means the student never named one, and a gap in
    // the dotted line would read as a rendering fault.
    expect(getProjectMeta({ ...project, field: null })).toEqual([
      "Thesis",
      "Undergraduate",
      "IMRaD",
      "APA 7",
    ]);
  });

  it("drops a field that is present but empty", () => {
    expect(getProjectMeta({ ...project, field: "" })).toHaveLength(4);
  });
});
