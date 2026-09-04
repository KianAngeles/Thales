import { ResearchPhase } from "@prisma/client";

// The six phases, as the workspace presents them.
//
// `ResearchProject.phase` is advisory: every tab is navigable at any time, and
// nothing here gates anything. What this module decides is what the workspace
// *says* — the tab labels, the "next step" line on the dashboard card, and the
// sentence an empty tab shows instead of a blank panel.

export type ResearchPhaseDescriptor = {
  phase: ResearchPhase;
  /** Tab label. One word wherever the phase allows it. */
  label: string;
  /** Imperative, and specific enough to act on without opening the tab. */
  nextStep: string;
  /**
   * What this phase is waiting on, for the empty state of a tab that cannot
   * do anything yet. Names the missing input rather than apologising.
   */
  prerequisite: string;
};

/**
 * Canonical order: the order a paper is actually written in, which is also the
 * order the tabs render in. A test asserts this covers every member of the
 * Prisma enum — a phase missing here would be a phase with no tab.
 */
export const RESEARCH_PHASE_ORDER = [
  ResearchPhase.QUESTION,
  ResearchPhase.SOURCES,
  ResearchPhase.SYNTHESIS,
  ResearchPhase.OUTLINE,
  ResearchPhase.DRAFT,
  ResearchPhase.REVIEW,
] as const satisfies readonly ResearchPhase[];

const DESCRIPTORS: Record<ResearchPhase, ResearchPhaseDescriptor> = {
  [ResearchPhase.QUESTION]: {
    phase: ResearchPhase.QUESTION,
    label: "Question",
    nextStep: "Turn your topic into a research question",
    prerequisite: "Start with a topic",
  },
  [ResearchPhase.SOURCES]: {
    phase: ResearchPhase.SOURCES,
    label: "Sources",
    nextStep: "Add the literature you are working from",
    prerequisite: "Save a research question before adding sources",
  },
  [ResearchPhase.SYNTHESIS]: {
    phase: ResearchPhase.SYNTHESIS,
    label: "Synthesis",
    nextStep: "Build your literature matrix",
    prerequisite: "Add sources before synthesising",
  },
  [ResearchPhase.OUTLINE]: {
    phase: ResearchPhase.OUTLINE,
    label: "Outline",
    nextStep: "Plan the sections your paper needs",
    prerequisite: "Synthesise your sources before outlining",
  },
  [ResearchPhase.DRAFT]: {
    phase: ResearchPhase.DRAFT,
    label: "Draft",
    nextStep: "Write your first section",
    prerequisite: "Outline the paper before drafting",
  },
  [ResearchPhase.REVIEW]: {
    phase: ResearchPhase.REVIEW,
    label: "Review",
    nextStep: "Check the paper against its brief",
    prerequisite: "Draft a section before reviewing",
  },
};

export function getPhase(phase: ResearchPhase): ResearchPhaseDescriptor {
  return DESCRIPTORS[phase];
}

export function getPhases(): ResearchPhaseDescriptor[] {
  return RESEARCH_PHASE_ORDER.map(getPhase);
}

/** The phase that follows, or null at the end of the sequence. */
export function getPhaseAfter(phase: ResearchPhase): ResearchPhase | null {
  const index = RESEARCH_PHASE_ORDER.indexOf(phase);

  return RESEARCH_PHASE_ORDER[index + 1] ?? null;
}

/**
 * The line the dashboard card and the workspace header show.
 *
 * An archived project reports that it is archived rather than the step it was
 * on: prompting someone to keep drafting a paper they deliberately shelved is
 * the wrong nudge, and it is the only case where the phase is not the answer.
 */
export function getNextStep(project: {
  phase: ResearchPhase;
  archivedAt: Date | null;
}): string {
  if (project.archivedAt) {
    return "Archived";
  }

  return getPhase(project.phase).nextStep;
}

/**
 * The phase as it appears in `?tab=`.
 *
 * Lower case, so a shared link reads as a place — `?tab=sources` rather than
 * `?tab=SOURCES`. The enum member is the source of truth either way; this is
 * only how it is spelled in a URL.
 */
export function toPhaseParam(phase: ResearchPhase): string {
  return phase.toLowerCase();
}

/**
 * Resolve `?tab=` to a phase, falling back to the first one.
 *
 * The value arrives off the URL, so it is arbitrary user input and is matched
 * against the canonical list rather than used as a key: indexing a record with
 * it would answer for `__proto__` and `constructor`, which is how a hand-edited
 * param turns into a tab that renders undefined. Anything unrecognised opens
 * the workspace where it opens with no param at all, which is the honest
 * answer to a link whose tab no longer exists.
 *
 * The parameter is typed as loosely as Next actually delivers it. A repeated
 * `?tab=sources&tab=draft` arrives as an array, not a string, and a string
 * method called on that throws during the server render — answering a
 * hand-edited URL with a 500 instead of a tab.
 */
export function parsePhaseParam(
  value: string | string[] | null | undefined,
): ResearchPhase {
  const normalized = typeof value === "string" ? value.toLowerCase() : undefined;

  return (
    RESEARCH_PHASE_ORDER.find((phase) => toPhaseParam(phase) === normalized) ??
    RESEARCH_PHASE_ORDER[0]
  );
}
