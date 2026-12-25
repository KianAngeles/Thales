import "server-only";

import { Prisma, type AiProvider, type DraftAssistMode } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { readSectionBrief } from "@/src/features/research/domain/outline";
import { menuParts } from "@/src/features/research/domain/template-parts";
import { draftFormat } from "@/src/features/research/domain/part-formats";
import { readQuestionFields } from "@/src/features/research/domain/project-fields";
import { questionLines } from "@/src/features/research/domain/question-feed";
import {
  isGeneratedProse,
  type DraftSection,
  type GeneratedProse,
} from "@/src/features/research/server/drafting";

// The one place a section's draft columns are written (R5-4).
//
// The rules grounding-and-citations.md §7 makes about those columns are
// properties of what this module will and will not do, so they hold for every
// caller rather than for the ones that remembered:
//
// - **Coach output never becomes section content.** `writeGeneratedProse`
//   accepts only prose server/drafting.ts issued, checked at runtime as well as
//   by type, so a Coach turn — or anything shaped like prose — is refused
//   before a write is attempted. There is no function here that writes Coach
//   output anywhere.
// - **studentContent and aiContent stay two columns.** A generation writes the
//   AI side and nothing of the student's; a save writes the student's side
//   and nothing of the AI's.
// - **The student's text is stored as they wrote it.** A save writes the
//   string it is given — citations, spacing and all — and nothing here trims,
//   normalizes or repairs it (R5-8).
// - **aiFirstUsedAt and aiStrongestMode are not written from here.** The
//   database owns both: the `ResearchSection_ai_provenance` trigger stamps
//   aiFirstUsedAt when aiContent first becomes non-empty, and raises the
//   aiStrongestMode high-water mark from the aiContentMode written here — never
//   lowering either, whatever a write sends (D12, roadmap.md §11).
//
// Every query filters `userId` directly and the project too, for
// server/sections.ts's reason (roadmap.md §12 risk 9).
//
// **Parts only** (piece 2a). A chapter holds no writing, so every read a
// generation starts from and every write here carries `parentId: { not: null }`:
// a chapter id reads as "not found" and updates nothing. Draft, Coach,
// Structure and critique all start from `readDraftSection`, so they refuse a
// chapter before anything is priced or held.

export type DraftSectionRow = DraftSection & {
  id: string;
  projectId: string;
  studentContent: string;
};

/**
 * The part a draft is for, owner- and project-scoped, or null — null for a
 * chapter too, which holds no writing.
 *
 * Read with its chapter in the same query (piece 2a): the prompt names the
 * part as a part of that chapter, the part's fixed purpose and avoid come from
 * the template, and a part with no brief of its own drafts with the chapter's.
 */
export async function readDraftSection(
  userId: string,
  projectId: string,
  sectionId: string,
): Promise<DraftSectionRow | null> {
  const row = await prisma.researchSection.findFirst({
    where: { id: sectionId, projectId, userId, parentId: { not: null } },
    select: {
      id: true,
      projectId: true,
      title: true,
      slot: true,
      wordTarget: true,
      brief: true,
      studentContent: true,
      format: true,
      formatOptions: true,
      parent: { select: { title: true, slot: true, brief: true } },
      project: {
        select: { template: true, subQuestions: true, scope: true, variables: true, hypotheses: true },
      },
    },
  });

  if (!row) {
    return null;
  }

  const { parent, project, format: storedFormat, formatOptions, ...section } = row;

  const own = readSectionBrief(section.brief);
  const inherited = !own && parent ? readSectionBrief(parent.brief) : null;
  const guide = parent
    ? menuParts(project.template, parent.slot).find((part) => part.slot === section.slot)
    : undefined;

  return {
    ...section,
    brief: own ?? inherited,
    briefFromChapter: Boolean(inherited),
    chapter: parent ? { title: parent.title, slot: parent.slot } : null,
    guide: guide ? { purpose: guide.purpose, avoid: guide.avoid } : null,
    ...draftFormat(section.slot, storedFormat, formatOptions),
    questionLines: questionLines(section.slot, readQuestionFields(project)),
  };
}

/** One section as the Draft tab shows it: both columns, kept apart. */
export type DraftTabSection = {
  id: string;
  /** The chapter this part belongs to; null for a chapter row. */
  parentId: string | null;
  /** What the part is (domain/template-parts.ts); decides its formats. */
  slot: string;
  /** The stored format key, read through resolveFormat (piece 2b). */
  format: string | null;
  /** The stored format options, read through readFormatOptions. */
  formatOptions: unknown;
  /** Which format produced the current aiContent; drives the "Outdated" note. */
  aiContentFormat: string | null;
  /** The Conceptual Framework diagram beside aiContent, read through readFrameworkDiagram. */
  aiDiagram: unknown;
  title: string;
  order: number;
  wordTarget: number | null;
  studentContent: string;
  aiContent: string;
  /** Which mode wrote the current aiContent: a scaffold or a draft. */
  aiContentMode: DraftAssistMode | null;
  /** Who wrote the current aiContent; absent or null when not recorded. */
  aiProvider?: AiProvider | null;
  aiWasBackup?: boolean | null;
  aiFirstUsedAt: Date | null;
  aiStrongestMode: DraftAssistMode | null;
};

/** Every section of a project, in outline order, owner-scoped. */
export async function listDraftSections(
  userId: string,
  projectId: string,
): Promise<DraftTabSection[]> {
  return prisma.researchSection.findMany({
    where: { projectId, userId },
    orderBy: { order: "asc" },
    select: {
      id: true,
      parentId: true,
      slot: true,
      format: true,
      formatOptions: true,
      aiContentFormat: true,
      aiDiagram: true,
      title: true,
      order: true,
      wordTarget: true,
      studentContent: true,
      aiContent: true,
      aiContentMode: true,
      aiProvider: true,
      aiWasBackup: true,
      aiFirstUsedAt: true,
      aiStrongestMode: true,
    },
  });
}

type StudentTextWrite =
  | { status: "saved" }
  | { status: "missing" }
  /** Saved elsewhere since this editor loaded it; `current` is what is stored. */
  | { status: "changed"; current: string };

/**
 * Writes the student's own text, exactly as given, to their side of a section.
 *
 * `basis` is the text the editor started from. The write lands only if that is
 * still what is stored — one statement, so the transaction pooler can make it
 * safe — so a second tab cannot silently overwrite a save made in the first.
 * On a miss, the row is read to say which it was: gone, or changed.
 */
export async function writeStudentText(
  userId: string,
  projectId: string,
  sectionId: string,
  text: string,
  basis: string,
): Promise<StudentTextWrite> {
  const { count } = await prisma.researchSection.updateMany({
    where: { id: sectionId, projectId, userId, parentId: { not: null }, studentContent: basis },
    data: { studentContent: text },
  });

  if (count === 1) {
    return { status: "saved" };
  }

  const row = await prisma.researchSection.findFirst({
    where: { id: sectionId, projectId, userId, parentId: { not: null } },
    select: { studentContent: true },
  });

  return row ? { status: "changed", current: row.studentContent } : { status: "missing" };
}

/**
 * Writes generated prose to the AI side of a section.
 *
 * Returns false when the section is not the caller's or not in this project.
 * Throws — writing nothing — for anything drafting.ts did not issue.
 */
export async function writeGeneratedProse(
  userId: string,
  projectId: string,
  sectionId: string,
  prose: GeneratedProse,
): Promise<boolean> {
  if (!isGeneratedProse(prose)) {
    throw new Error(
      "Only prose the drafting module generated can be written to a section.",
    );
  }

  const { count } = await prisma.researchSection.updateMany({
    where: { id: sectionId, projectId, userId, parentId: { not: null } },
    data: {
      aiContent: prose.text,
      aiContentMode: prose.mode,
      aiProvider: prose.text ? prose.provider : null,
      aiWasBackup: prose.text ? prose.wasBackup : null,
      aiPackSourceIds: [...prose.packSourceIds],
      aiContentFormat: prose.formatKey,
      // Written with aiContent and cleared with it: a run without a diagram
      // leaves no stale one from an earlier run beside new text.
      aiDiagram: prose.diagram ?? Prisma.DbNull,
    },
  });

  return count === 1;
}
