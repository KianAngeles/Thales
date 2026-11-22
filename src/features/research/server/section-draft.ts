import "server-only";

import type { DraftAssistMode } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { readSectionBrief } from "@/src/features/research/domain/outline";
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
//   AI side and nothing of the student's; a save writes the student's side and
//   nothing of the AI's; a mode change writes the mode alone. Nothing here
//   takes one text and splits it, or joins the two.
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

export type DraftSectionRow = DraftSection & {
  id: string;
  projectId: string;
  assistMode: DraftAssistMode;
  studentContent: string;
};

/** The section a draft is for, owner- and project-scoped, or null. */
export async function readDraftSection(
  userId: string,
  projectId: string,
  sectionId: string,
): Promise<DraftSectionRow | null> {
  const row = await prisma.researchSection.findFirst({
    where: { id: sectionId, projectId, userId },
    select: {
      id: true,
      projectId: true,
      title: true,
      slot: true,
      wordTarget: true,
      brief: true,
      assistMode: true,
      studentContent: true,
    },
  });

  return row ? { ...row, brief: readSectionBrief(row.brief) } : null;
}

/** One section as the Draft tab shows it: both columns, kept apart. */
export type DraftTabSection = {
  id: string;
  title: string;
  order: number;
  wordTarget: number | null;
  studentContent: string;
  aiContent: string;
  /** Which mode wrote the current aiContent: a scaffold or a draft. */
  aiContentMode: DraftAssistMode | null;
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
      title: true,
      order: true,
      wordTarget: true,
      studentContent: true,
      aiContent: true,
      aiContentMode: true,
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
    where: { id: sectionId, projectId, userId, studentContent: basis },
    data: { studentContent: text },
  });

  if (count === 1) {
    return { status: "saved" };
  }

  const row = await prisma.researchSection.findFirst({
    where: { id: sectionId, projectId, userId },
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
    where: { id: sectionId, projectId, userId },
    data: {
      aiContent: prose.text,
      aiContentMode: prose.mode,
      aiPackSourceIds: [...prose.packSourceIds],
    },
  });

  return count === 1;
}

/**
 * Records the section's assist mode. The mode only — a mode change is not an
 * edit and not a generation, and touches neither column of text.
 *
 * Gated by the caller (actions/draft.ts) through domain/assist-mode.ts.
 */
export async function setSectionAssistMode(
  userId: string,
  projectId: string,
  sectionId: string,
  mode: DraftAssistMode,
): Promise<boolean> {
  const { count } = await prisma.researchSection.updateMany({
    where: { id: sectionId, projectId, userId },
    data: { assistMode: mode },
  });

  return count === 1;
}
