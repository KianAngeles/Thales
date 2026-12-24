import "server-only";

import { RESEARCH_TOPIC_MAX_LENGTH } from "@/src/features/research/domain/limits";
import { isChapter } from "@/src/features/research/domain/outline-tree";
import type { ResearchArtifactRow } from "@/src/features/research/server/artifacts";
import {
  critiqueRequestSize,
  type CritiquePromptInput,
} from "@/src/features/research/server/critique";
import { outlineRequestSize, type OutlineBriefInput } from "@/src/features/research/server/outline";
import { coachRequestSize, type QuestionCoachInput } from "@/src/features/research/server/question-coach";
import {
  briefInputFor,
  briefTargets,
  outlineInputFor,
} from "@/src/features/research/server/run-inputs";
import type { OutlineSection } from "@/src/features/research/server/sections";
import { packFromSources } from "@/src/features/research/server/source-pack";
import { synthesisRequestSize, type SynthesisInput } from "@/src/features/research/server/synthesis";
import type { UsageEstimate } from "@/src/features/usage/domain/credits";
import { estimatePromptGeneration } from "@/src/features/usage/domain/estimates";

// The most each research run can cost. A button shows this number and the run
// holds it, so both come from here, made from the input the run sends (built by
// run-inputs.ts). The AI review and a source card are priced where they already
// were: `prepareProjectReview(...).estimate` and `sourceCardEstimate()`.

/** For the longest topic allowed, so the price doesn't move while typing. */
export function coachPrice(project: Omit<QuestionCoachInput, "topic">): UsageEstimate {
  return estimatePromptGeneration(
    coachRequestSize({ ...project, topic: "x".repeat(RESEARCH_TOPIC_MAX_LENGTH) }),
  );
}

/** Every chapter's brief, in one call. */
export function outlinePrice(input: OutlineBriefInput): UsageEstimate {
  return estimatePromptGeneration(outlineRequestSize(input));
}

/** One brief: the same request, with one section and its own sources. */
export function briefPrice(
  input: OutlineBriefInput & { sectionScope: { hasSynthesis: boolean } },
): UsageEstimate {
  return estimatePromptGeneration(outlineRequestSize(input));
}

export type OutlinePrices = {
  /** Null with no chapters: there is nothing to write briefs for. */
  all: number | null;
  /** One brief alone, by section id. */
  briefs: Record<string, number>;
};

/** Every price on the Outline tab, from the rows the page already has. */
export function outlinePrices(
  project: Parameters<typeof outlineInputFor>[0] & { template: Parameters<typeof briefTargets>[1] },
  sections: readonly OutlineSection[],
  sources: Parameters<typeof packFromSources>[0],
  artifacts: readonly ResearchArtifactRow[],
): OutlinePrices {
  const chapters = sections.filter(isChapter);

  return {
    all: chapters.length === 0 ? null : outlinePrice(outlineInputFor(
      project, packFromSources(sources), artifacts, briefTargets(chapters, project.template),
    )).credits,
    briefs: Object.fromEntries(sections.map((section) => {
      // As `assembleSectionPack` reads them: a chapter's are its parts' too.
      const assigned = new Set(sections
        .filter(({ id, parentId }) => id === section.id || parentId === section.id)
        .flatMap(({ sourceIds }) => sourceIds));

      return [section.id, briefPrice(briefInputFor(
        project,
        packFromSources(sources.filter(({ id }) => assigned.has(id))),
        artifacts,
        briefTargets([section], project.template, sections)[0]!,
      )).credits];
    })),
  };
}

export function synthesisPrice(input: SynthesisInput): UsageEstimate {
  return estimatePromptGeneration(synthesisRequestSize(input));
}

/** The student's text counts in steps (`critiqueRequestSize`), so a small edit doesn't move it. */
export function critiquePrice(input: CritiquePromptInput): UsageEstimate {
  return estimatePromptGeneration(critiqueRequestSize(input));
}
