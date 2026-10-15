import type { AiProvider } from "@prisma/client";

// What critique reports (R5-6). The shape is the first half of "critique never
// writes": a report holds findings about the student's own text — what is
// wrong, where, and why — and no field that could be written into a section.
// There is no "suggestion" or "rewrite": critique points, the student fixes.

/** Problems the model reports, per roadmap.md §8. */
export const MODEL_CRITIQUE_KINDS = [
  "unsupported-claim",
  "citation-mismatch",
  "no-topic-sentence",
  "hedging",
  "tense-drift",
] as const;

/**
 * Citation problems found without a model, from R5-5's checks: a citation that
 * resolves to no source in the project, one to a project source this section
 * does not have assigned (so its claim could not be checked), and a source
 * named in the text instead of cited.
 */
export const CHECK_CRITIQUE_KINDS = [
  "unresolved-citation",
  "unchecked-citation",
  "named-source",
] as const;

export type CritiqueKind =
  | (typeof MODEL_CRITIQUE_KINDS)[number]
  | (typeof CHECK_CRITIQUE_KINDS)[number];

export type CritiqueFinding = {
  readonly kind: CritiqueKind;
  /** 1-based, or null when the finding is about the whole text. */
  readonly paragraph: number | null;
  /**
   * The span of the student's own text the finding is about, with citation
   * markers removed, or empty for a whole-paragraph finding. Always their
   * words: a quote they did not write is dropped before it gets here.
   */
  readonly quote: string;
  /** What is wrong and why, addressed to the student. Never a rewrite. */
  readonly note: string;
};

export type CritiqueReport = {
  readonly kind: "critique";
  readonly findings: readonly CritiqueFinding[];
  readonly provider: AiProvider;
  readonly model: string;
};
