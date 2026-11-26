import "server-only";

import { DraftAssistMode } from "@prisma/client";
import {
  offeredModes,
  type SectionAssist,
  type SectionAssistOptions,
} from "@/src/features/research/domain/assist-mode";
import { readPreferences } from "@/src/features/settings/server/read";
import type { ResearchDraftMode } from "@/src/features/settings/domain/defaults";
import type { UsageEstimate } from "@/src/features/usage/domain/credits";
import { estimatePromptGeneration } from "@/src/features/usage/domain/estimates";
import {
  coachRequestSize,
  proseRequestSize,
  type DraftSection,
  type ProseDraftInput,
} from "@/src/features/research/server/drafting";
import { readDraftSection } from "@/src/features/research/server/section-draft";
import {
  assembleSectionPack,
  type SectionPackResult,
} from "@/src/features/research/server/source-pack";

// What the assist-mode picker shows for one section (R5-9), and the one place a
// section's generation is built and priced.
//
// The picker's cost line and the action's meter read the same function,
// `generationEstimate`, over the same input from `draftInputFor`. So the
// credits a student is shown before a generation are the hold `runMetered`
// takes for it — the figure #126 measured (Coach 69, Structure 109, Draft 202
// on a realistic three-source section), computed for this section's own pack
// rather than quoted.

type DraftProject = {
  researchQuestion: string | null;
  field: string | null;
  level: string;
  paperType: string;
};

/**
 * One section's generation input. Deliberately no student text: Structure and
 * Draft write from the sources, never from a rewrite of what the student wrote.
 */
export function draftInputFor(
  project: DraftProject,
  section: DraftSection,
  sectionPack: SectionPackResult,
): ProseDraftInput {
  return {
    section: {
      title: section.title,
      slot: section.slot,
      wordTarget: section.wordTarget,
      brief: section.brief,
    },
    sectionPack,
    researchQuestion: project.researchQuestion,
    field: project.field,
    level: project.level,
    paperType: project.paperType,
  };
}

/**
 * The hold one generation takes. Coach also reads the student's saved text,
 * which is what it coaches; Structure and Draft never see it.
 */
export function generationEstimate(
  input: ProseDraftInput,
  mode: DraftAssistMode,
  studentText: string,
): UsageEstimate {
  return mode === DraftAssistMode.COACH
    ? estimatePromptGeneration(coachRequestSize({ ...input, studentText }))
    : estimatePromptGeneration(proseRequestSize(input, mode));
}

export function describeSectionAssist(
  project: DraftProject,
  section: DraftSection & { studentContent: string },
  sectionPack: SectionPackResult,
  preference: ResearchDraftMode,
): SectionAssistOptions {
  const offered = offeredModes({ preference, hasAssignedSources: sectionPack.packed.length > 0 });
  const input = draftInputFor(project, section, sectionPack);
  return {
    offered,
    preference,
    holds: Object.fromEntries(offered.map(({ mode }) => [mode, generationEstimate(input, mode, section.studentContent).credits])),
    hasResearchQuestion: Boolean(project.researchQuestion),
  };
}

/** The picker's view of one section, owner- and project-scoped, or null. */
export async function readSectionAssist(
  userId: string,
  project: DraftProject & { id: string },
  sectionId: string,
): Promise<SectionAssist | null> {
  const section = await readDraftSection(userId, project.id, sectionId);

  if (!section) {
    return null;
  }

  // The same three reads, and the same rule, as the server gate in
  // actions/draft.ts: what is offered here is what a request is accepted for.
  const [preferences, sectionPack] = await Promise.all([
    readPreferences(userId),
    assembleSectionPack(userId, project.id, sectionId),
  ]);

  return {
    assistMode: section.assistMode,
    ...describeSectionAssist(project, section, sectionPack, preferences.researchDraftMode),
  };
}
