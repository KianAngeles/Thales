import { ResearchTemplate } from "@prisma/client";

// The three paper shapes, as data.
//
// `PRODUCT.md` and the plan both insist these are data rather than a hardcoded
// prompt, which is why a template change is an edit to this file and not a
// migration: `ResearchSection.slot` is a String precisely so a student can add
// a section no template ever named.
//
// Nothing consumes these until R4, which creates one section row per slot with
// `createMany` behind `@@unique([projectId, order])`. That is why `order` is
// asserted to be gapless and why the slot keys must stay unique — a duplicate
// here is a failed insert there, and a gap is a hole in the outline.

export type ResearchTemplateSlot = {
  /**
   * Stable key written to `ResearchSection.slot`. Lower-case and hyphenated,
   * never the display title: renaming a heading must not orphan the rows that
   * point at it.
   */
  slot: string;
  /** The heading a student sees, and the default section title. */
  title: string;
  /** Position within the paper, zero-based and consecutive. */
  order: number;
};

function slots(
  entries: ReadonlyArray<{ slot: string; title: string }>,
): ReadonlyArray<ResearchTemplateSlot> {
  // Order is derived rather than written out, so inserting a section in the
  // middle cannot leave a duplicate or a gap behind.
  return entries.map((entry, index) => ({ ...entry, order: index }));
}

export const RESEARCH_TEMPLATES: Record<
  ResearchTemplate,
  ReadonlyArray<ResearchTemplateSlot>
> = {
  /** The scientific article shape. */
  [ResearchTemplate.IMRAD]: slots([
    { slot: "introduction", title: "Introduction" },
    // Key matches the other templates on purpose; only the title is IMRaD's.
    { slot: "methodology", title: "Methods" },
    { slot: "results", title: "Results" },
    { slot: "discussion", title: "Discussion" },
  ]),

  /** The format many institutions require of an undergraduate thesis. */
  [ResearchTemplate.FIVE_CHAPTER]: slots([
    { slot: "introduction", title: "The Problem and Its Setting" },
    { slot: "rrl", title: "Review of Related Literature" },
    { slot: "methodology", title: "Research Methodology" },
    { slot: "results", title: "Results and Discussion" },
    { slot: "conclusion", title: "Summary, Conclusions, and Recommendations" },
  ]),

  /**
   * Chapters 1-3 only. A proposal is written before the study runs, so it has
   * no results to report and nothing to conclude — offering those slots would
   * invite a student to write the two chapters they cannot yet have.
   */
  [ResearchTemplate.PROPOSAL]: slots([
    { slot: "introduction", title: "The Problem and Its Setting" },
    { slot: "rrl", title: "Review of Related Literature" },
    { slot: "methodology", title: "Research Methodology" },
  ]),
};

/**
 * The slots for a template, as a fresh array.
 *
 * Copied on the way out because the templates are module-level constants: a
 * caller that sorted or spliced the returned array in place would change the
 * shape of every project created afterwards in that process.
 */
export function getTemplateSlots(
  template: ResearchTemplate,
): ResearchTemplateSlot[] {
  return RESEARCH_TEMPLATES[template].map((slot) => ({ ...slot }));
}
