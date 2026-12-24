import "server-only";

import { ResearchArtifactKind } from "@prisma/client";
import { buildSynthesisDigest } from "@/src/features/research/domain/outline";
import { menuParts, OPENING_PART } from "@/src/features/research/domain/template-parts";
import { getTemplateSlots } from "@/src/features/research/domain/templates";
import { readGapAnalysis, readThemeMap } from "@/src/features/research/domain/synthesis";
import type { ResearchArtifactRow } from "@/src/features/research/server/artifacts";
import type { CritiquePromptInput } from "@/src/features/research/server/critique";
import type { DraftSection } from "@/src/features/research/server/drafting";
import type { BriefTarget, OutlineBriefInput } from "@/src/features/research/server/outline";
import type { SectionPackResult, SourcePackResult } from "@/src/features/research/server/source-pack";
import type { SynthesisInput } from "@/src/features/research/server/synthesis";

// What each run sends, built from rows already read. The page prices a run
// from these and the action sends them, so the two can't disagree about what is
// being paid for.

type RunProject = {
  researchQuestion: string | null;
  field: string | null;
  level: string;
  paperType: string;
};

export function synthesisInputFor(
  project: Pick<RunProject, "researchQuestion" | "field">,
  pack: SourcePackResult,
): SynthesisInput {
  return {
    packed: pack.packed,
    pack: pack.pack,
    researchQuestion: project.researchQuestion,
    field: project.field,
  };
}

/** Critique's prompt. The student's text is the saved one, trimmed. */
export function critiqueInputFor(
  project: RunProject,
  section: DraftSection & { studentContent: string },
  sectionPack: SectionPackResult,
): CritiquePromptInput {
  return {
    section: {
      title: section.title,
      slot: section.slot,
      wordTarget: section.wordTarget,
      brief: section.brief,
      chapter: section.chapter,
      briefFromChapter: section.briefFromChapter,
      guide: section.guide,
    },
    sectionPack,
    studentText: section.studentContent.trim(),
    researchQuestion: project.researchQuestion,
    field: project.field,
    level: project.level,
    paperType: project.paperType,
  };
}

/** The input for every chapter's brief: the whole project pack. */
export function outlineInputFor(
  project: RunProject,
  pack: SourcePackResult,
  artifacts: readonly ResearchArtifactRow[],
  targets: BriefTarget[],
  options: { requireEverySource: boolean } = { requireEverySource: false },
): OutlineBriefInput {
  return {
    sections: targets,
    packed: pack.packed,
    pack: pack.pack,
    researchQuestion: project.researchQuestion,
    field: project.field,
    level: project.level,
    paperType: project.paperType,
    synthesisDigest: digestFor(pack, artifacts, options),
  };
}

/**
 * The input for one section's brief (#108, approved 21 September 2026): only
 * the sources assigned to it, and only the synthesis claims those sources
 * wholly support.
 */
export function briefInputFor(
  project: RunProject,
  sectionPack: SourcePackResult,
  artifacts: readonly ResearchArtifactRow[],
  target: BriefTarget,
) {
  return {
    ...outlineInputFor(project, sectionPack, artifacts, [target], { requireEverySource: true }),
    sectionScope: { hasSynthesis: Boolean(findSynthesis(artifacts)) },
  };
}

function findSynthesis(artifacts: readonly ResearchArtifactRow[]) {
  const themeMap = artifacts.find(({ kind }) => kind === ResearchArtifactKind.THEME_MAP);
  const gapAnalysis = artifacts.find(({ kind }) => kind === ResearchArtifactKind.GAP_ANALYSIS);

  return themeMap || gapAnalysis ? { themeMap, gapAnalysis } : null;
}

function digestFor(
  pack: SourcePackResult,
  artifacts: readonly ResearchArtifactRow[],
  options: { requireEverySource: boolean },
): string {
  const synthesis = findSynthesis(artifacts);

  // Renumbered against *this* pack rather than reusing the ids the artifact
  // stored: a source excluded from this pack shifts every index after it, and a
  // digest citing the old numbering would hand the model markers that resolve
  // to the wrong paper.
  return synthesis
    ? buildSynthesisDigest(
        readThemeMap(synthesis.themeMap?.content),
        readGapAnalysis(synthesis.gapAnalysis?.content),
        new Map(pack.packed.map((entry) => [entry.id, entry.index])),
        options,
      )
    : "";
}

type TargetRow = { id: string; slot: string; title: string; order: number; parentId: string | null };

/**
 * What a brief generator is told each target must accomplish.
 *
 * A chapter takes its template slot's purpose. A part (piece 2a — only ever
 * one at a time, on request) takes its template part's, and the opening of a
 * chapter a fixed sentence; a part the student named gets the generic one.
 */
export function briefTargets(
  sections: readonly TargetRow[],
  template: Parameters<typeof getTemplateSlots>[0],
  outline: readonly TargetRow[] = sections,
): BriefTarget[] {
  const bySlot = new Map(
    getTemplateSlots(template).map((slot) => [slot.slot, slot]),
  );

  return sections.map((section) => {
    if (section.parentId !== null) {
      const chapter = outline.find((row) => row.id === section.parentId);
      const part = chapter
        ? menuParts(template, chapter.slot).find((entry) => entry.slot === section.slot)
        : undefined;
      const opening = section.slot === OPENING_PART.slot;

      return {
        id: section.id,
        slot: section.slot,
        title: opening && chapter ? `${chapter.title} (opening)` : section.title,
        order: section.order,
        purpose:
          part?.purpose ??
          (opening
            ? "Open the chapter: say what it covers and how its parts lead into each other."
            : "A part the student added themselves. Infer what it has to accomplish from its title and its chapter."),
        avoid: part?.avoid ?? "Anything another part of this chapter already covers.",
      };
    }

    const slot = bySlot.get(section.slot);

    return {
      id: section.id,
      slot: section.slot,
      title: section.title,
      order: section.order,
      // A section the student added has no template entry, so it gets a generic
      // structural purpose rather than nothing. The model still writes its
      // argument and its literature points; only this framing is absent.
      purpose:
        slot?.purpose ??
        "A section the student added themselves. Infer what it has to accomplish from its title and its position in the paper.",
      avoid: slot?.avoid ?? "Anything another section already covers.",
    };
  });
}
