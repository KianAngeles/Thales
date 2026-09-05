import type { Feasibility } from "@/src/features/research/domain/question";

import {
  CitationStyle,
  ResearchLevel,
  ResearchPaperType,
  ResearchTemplate,
} from "@prisma/client";

// How the project enums are spelled for a reader.
//
// Here rather than beside the component that first needed them: the library
// row and the workspace header describe the same project, and the workspace
// header renders on the server. Everything exported from a `"use client"`
// module reaches a Server Component as a client reference rather than a plain
// object, so a label map living in `project-card.tsx` could not be read during
// a server render at all — and a second copy is exactly how "APA 7" in one
// place becomes "APA7" in the other.
//
// `Record<Enum, string>` rather than a lookup with a fallback: adding a member
// to any of these enums should fail the build here, not render a blank.

export const RESEARCH_PAPER_TYPE_LABELS: Record<ResearchPaperType, string> = {
  [ResearchPaperType.THESIS]: "Thesis",
  [ResearchPaperType.CAPSTONE]: "Capstone",
  [ResearchPaperType.TERM_PAPER]: "Term paper",
  [ResearchPaperType.RESEARCH_PROPOSAL]: "Research proposal",
};

export const RESEARCH_LEVEL_LABELS: Record<ResearchLevel, string> = {
  [ResearchLevel.SENIOR_HIGH]: "Senior high",
  [ResearchLevel.UNDERGRADUATE]: "Undergraduate",
  [ResearchLevel.GRADUATE]: "Graduate",
};

export const RESEARCH_TEMPLATE_LABELS: Record<ResearchTemplate, string> = {
  [ResearchTemplate.IMRAD]: "IMRaD",
  [ResearchTemplate.FIVE_CHAPTER]: "Five chapter",
  [ResearchTemplate.PROPOSAL]: "Proposal",
};

export const CITATION_STYLE_LABELS: Record<CitationStyle, string> = {
  [CitationStyle.APA7]: "APA 7",
  [CitationStyle.MLA9]: "MLA 9",
  [CitationStyle.IEEE]: "IEEE",
  [CitationStyle.CHICAGO]: "Chicago",
};

/**
 * The descriptive line under a project title: what kind of paper, at what
 * level, in what field, on what template, in what style. Nulls drop out, so a
 * project with no field named shows four entries rather than an empty gap.
 */
export function getProjectMeta(project: {
  field: string | null;
  paperType: ResearchPaperType;
  level: ResearchLevel;
  template: ResearchTemplate;
  citationStyle: CitationStyle;
}): string[] {
  return [
    RESEARCH_PAPER_TYPE_LABELS[project.paperType],
    RESEARCH_LEVEL_LABELS[project.level],
    project.field,
    RESEARCH_TEMPLATE_LABELS[project.template],
    CITATION_STYLE_LABELS[project.citationStyle],
  ].filter((entry): entry is string => Boolean(entry));
}

/**
 * Feasibility, as the Question tab spells it.
 *
 * The enum members are the coach's vocabulary, not a student's: "WEAK" reads
 * as a judgement on the question rather than on what one person can collect in
 * one term, which is the only thing the flag is about.
 */
export const FEASIBILITY_LABELS: Record<Feasibility, string> = {
  STRONG: "Feasible",
  MODERATE: "Demanding",
  WEAK: "A stretch",
};
