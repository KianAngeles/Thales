import "server-only";

import { DocumentOrigin, Prisma, ResearchPhase } from "@prisma/client";

import { cache } from "react";
import { prisma } from "@/src/lib/db/client";
import { attachedDocumentIds, documentUseSelect, keepOrphaned, orphanedDocumentWhere } from "@/src/features/documents/domain/orphan-documents.mjs";
import { removeStoredDocumentFiles } from "@/src/features/documents/server/remove-stored-files";
import { MAX_ACTIVE_RESEARCH_PROJECTS } from "@/src/features/research/domain/limits";
import type {
  ArchiveProjectInput,
  CreateProjectInput,
  DeleteProjectInput,
  RenameProjectInput,
} from "@/src/features/research/domain/schemas";
import type { CoachRunOutput } from "@/src/features/research/domain/question";
import type {
  ResearchProjectDetail,
  ResearchProjectListItem,
} from "@/src/features/research/domain/types";

// Every query here filters on `userId` in the `where` clause, never in
// application code after the fetch. That is the whole security model for owned
// rows (docs/architecture/security.md), and it is why the writes use
// `updateMany`/`deleteMany` rather than `update`/`delete`: the unique-argument
// forms only accept the id, so scoping the write to the caller would have to
// happen in a separate read, and a read-then-write is a hole.
//
// `userId` is always the caller's own, resolved from the session by the action.
// It is never read off a form field.

const projectListSelect = {
  id: true,
  title: true,
  field: true,
  paperType: true,
  level: true,
  template: true,
  citationStyle: true,
  phase: true,
  archivedAt: true,
  updatedAt: true,
} as const;

const projectDetailSelect = {
  ...projectListSelect,
  createdAt: true,
  // R1 writes these; the workspace Question tab renders them. They stay out
  // of projectListSelect because the library row shows none of them and the
  // Json columns are the largest thing on the model.
  topic: true,
  researchQuestion: true,
  subQuestions: true,
  scope: true,
  variables: true,
  hypotheses: true,
  questionEditedAt: true,
  // The last coach run, so a reload shows it instead of spending another
  // generation to get it back.
  coachOutput: true,
  coachGeneratedAt: true,
} as const;

/**
 * The project library, most recently touched first.
 *
 * Archived projects are excluded unless asked for: archive exists so a
 * finished thesis can leave the list without being destroyed, and a list that
 * still shows it has not done its job. Both shapes are covered by an index —
 * `[userId, archivedAt, updatedAt]` for the default, `[userId, updatedAt]`
 * for the other.
 */
export async function listProjects(
  userId: string,
  options?: { includeArchived?: boolean },
): Promise<ResearchProjectListItem[]> {
  return prisma.researchProject.findMany({
    where: options?.includeArchived
      ? { userId }
      : { userId, archivedAt: null },
    orderBy: { updatedAt: "desc" },
    select: projectListSelect,
  });
}

/**
 * One project, or null.
 *
 * Null covers both "no such project" and "someone else's project", and the
 * caller must not tell them apart: the route answers `notFound()` either way
 * rather than a 403, which would confirm the id exists.
 */
export async function getOwnedProject(
  userId: string,
  projectId: string,
): Promise<ResearchProjectDetail | null> {
  return prisma.researchProject.findFirst({
    where: { id: projectId, userId },
    select: projectDetailSelect,
  });
}

/** How many projects count against the cap, which archived ones do not. */
export async function countActiveProjects(userId: string) {
  return prisma.researchProject.count({
    where: { userId, archivedAt: null },
  });
}

export type CreateProjectResult =
  | { ok: true; id: string }
  | { ok: false; reason: "cap" };

/**
 * Create a project, unless the caller is at the cap.
 *
 * The count and the insert are two statements, not one transaction: the
 * `DATABASE_URL` pooler makes interactive transactions unsafe
 * (docs/architecture/overview.md). Two tabs submitting at the same instant can
 * therefore land one project over the cap. That is deliberate — the cap is a
 * guard rail on work in progress, not an invariant anything depends on, and
 * the alternative costs a lock this database cannot hold.
 */
export async function createProject(
  userId: string,
  input: CreateProjectInput,
): Promise<CreateProjectResult> {
  const active = await countActiveProjects(userId);

  if (active >= MAX_ACTIVE_RESEARCH_PROJECTS) {
    return { ok: false, reason: "cap" };
  }

  const project = await prisma.researchProject.create({
    data: {
      userId,
      title: input.title,
      field: input.field,
      paperType: input.paperType,
      level: input.level,
      template: input.template,
      citationStyle: input.citationStyle,
    },
    select: { id: true },
  });

  return { ok: true, id: project.id };
}

/**
 * The three scoped writes return whether they matched a row rather than
 * throwing. A miss means the id was stale or never the caller's, and the
 * action turns that into the same `notFound()` a direct GET would get.
 */
export async function renameProject(
  userId: string,
  input: RenameProjectInput,
): Promise<boolean> {
  const result = await prisma.researchProject.updateMany({
    where: { id: input.projectId, userId },
    data: { title: input.title },
  });

  return result.count > 0;
}

export async function setArchived(
  userId: string,
  input: ArchiveProjectInput,
): Promise<boolean> {
  const result = await prisma.researchProject.updateMany({
    where: { id: input.projectId, userId },
    // The column is the timestamp, so archiving records when. Unarchiving
    // clears it rather than keeping a "was archived at" the list would have
    // to learn to ignore.
    data: { archivedAt: input.archived ? new Date() : null },
  });

  return result.count > 0;
}

/**
 * Permanent, and everything the project owns cascades with it. In R0 that is
 * nothing; from R2 it is the student's sources, notes, sections and artifacts,
 * which is why the UI puts this behind a typed confirmation.
 *
 * PDFs only this project used go with it: a document hidden from the Library
 * (a fetched or uploaded source PDF) that no other project, source, chat,
 * study item or Library item uses. Their rows are deleted in the same
 * transaction; their stored files after commit, best effort, so a storage
 * failure can never undo the delete.
 */
export async function deleteProject(
  userId: string,
  input: DeleteProjectInput,
): Promise<boolean> {
  const { projectId } = input;
  const removed = await prisma.$transaction(async (tx) => {
    // Read before the cascade, while the project's sources still point at them.
    const candidates = await tx.document.findMany({
      where: { userId, researchSources: { some: { projectId, userId } } },
      select: documentUseSelect(projectId),
    });
    const attached = await attachedDocumentIds(tx, candidates.map((row) => row.id), {
      userId,
      OR: [{ researchProjectId: null }, { researchProjectId: { not: projectId } }],
    });
    const doomed = keepOrphaned(candidates, attached);

    const result = await tx.researchProject.deleteMany({ where: { id: projectId, userId } });
    if (result.count === 0) return null;
    if (doomed.length === 0) return [];

    // The rule again, now that the project's sources and chats are gone, so a
    // document something started using in the meantime survives. Message
    // attachments have no foreign key, so they are read again here.
    const attachedNow = await attachedDocumentIds(tx, doomed.map((row) => row.id), { userId });
    const still = doomed.filter((row) => !attachedNow.has(row.id));
    if (still.length === 0) return [];
    const ids = still.map((row) => row.id);
    const deleted = await tx.document.deleteMany({
      // `origin` repeats the shared rule with the Prisma enum, for typing only.
      where: { id: { in: ids }, userId, ...orphanedDocumentWhere, origin: { not: DocumentOrigin.LIBRARY } },
    });
    if (deleted.count === ids.length) return still;
    const survivors = new Set((await tx.document.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((row) => row.id));
    return still.filter((row) => !survivors.has(row.id));
  }, { timeout: 10_000 });
  if (removed === null) return false;
  if (removed.length > 0) {
    await removeStoredDocumentFiles(removed.map(({ storageBucket, storagePath }) => ({ storageBucket, storagePath })))
      .catch(() => undefined);
  }
  return true;
}

/**
 * Request-scoped so the workspace shell and its tabs can each ask for the
 * project without issuing the query twice. `cache` compares arguments with
 * `Object.is`, so both are positional primitives — an options object would
 * miss on every call.
 */
export const readOwnedProject = cache(getOwnedProject);

// --- R1: the question ------------------------------------------------------

export type SaveQuestionRecord = {
  projectId: string;
  researchQuestion: string;
  subQuestions: { question: string; rationale: string }[];
  scope: { inScope: string[]; delimitations: string[] };
  variables: { independent: string[]; dependent: string[]; mediating: string[] };
  hypotheses: { nullHypothesis: string; alternativeHypothesis: string };
  /**
   * Where the saved question came from.
   *
   * `Summary.editedAt` records that a human changed generated text, and this
   * is the same record for the same reason: accepting a coach candidate
   * unchanged is not an edit, and stamping it as one would make the
   * "edited by hand" marker meaningless the first time anybody used the coach.
   */
  source: "coach" | "manual";
  /**
   * The phase the project is on now, when the caller knows it. Omitted means
   * "leave the phase alone".
   */
  currentPhase?: ResearchPhase;
};

/**
 * Save the question and everything hanging off it.
 *
 * One `updateMany` rather than a read-then-write, for the reason the whole
 * file gives: the unique-argument forms take only the id, so scoping to the
 * caller would need a separate read, and a read-then-write is a hole.
 */
export async function saveQuestion(
  userId: string,
  input: SaveQuestionRecord,
): Promise<boolean> {
  const result = await prisma.researchProject.updateMany({
    where: { id: input.projectId, userId },
    data: {
      researchQuestion: input.researchQuestion,
      subQuestions: input.subQuestions,
      scope: input.scope,
      variables: input.variables,
      hypotheses: input.hypotheses,
      questionEditedAt: input.source === "manual" ? new Date() : null,
      // The proposal has done its job. Candidates left beside a saved
      // question present a settled decision as though it were still open,
      // and that holds however the question was arrived at — a student who
      // typed their own while the list was on screen has still finished
      // with it.
      // Prisma.DbNull, not null: on a nullable Json column a bare null is
      // ambiguous between the SQL NULL and the JSON value `null`, so the
      // client refuses it. This is the SQL NULL, which is what an empty
      // column means everywhere else here.
      coachOutput: Prisma.DbNull,
      coachGeneratedAt: null,
      // Only ever forwards. A student fixing a question while drafting is not
      // asking to be sent back to Sources, and the phase is what the dashboard
      // card and the next-step line read.
      ...(input.currentPhase === ResearchPhase.QUESTION
        ? { phase: ResearchPhase.SOURCES }
        : {}),
    },
  });

  return result.count > 0;
}

/**
 * Remember what the student asked the coach about.
 *
 * Deliberately writes nothing else. A coach run is not a save: the candidates
 * are a proposal, and advancing the phase or stamping an edit because someone
 * asked a question would claim work that has not happened. It exists so the
 * topic box is still filled in after a reload.
 */
export async function saveTopic(
  userId: string,
  projectId: string,
  topic: string,
): Promise<boolean> {
  const result = await prisma.researchProject.updateMany({
    where: { id: projectId, userId },
    data: { topic },
  });

  return result.count > 0;
}

/**
 * Keep the coach run, so a reload does not cost another generation.
 *
 * The two columns are always written together and always cleared together.
 * Output with no timestamp, or a timestamp with no output, is a half-run the
 * reader would need an opinion about, and there is no state of the world it
 * would honestly describe.
 */
export async function saveCoachRun(
  userId: string,
  projectId: string,
  output: CoachRunOutput,
): Promise<boolean> {
  const result = await prisma.researchProject.updateMany({
    where: { id: projectId, userId },
    data: { coachOutput: output, coachGeneratedAt: new Date() },
  });

  return result.count > 0;
}

/** Discard the run. The student is done with it, or it was never any use. */
export async function clearCoachRun(
  userId: string,
  projectId: string,
): Promise<boolean> {
  const result = await prisma.researchProject.updateMany({
    where: { id: projectId, userId },
    data: { coachOutput: Prisma.DbNull, coachGeneratedAt: null },
  });

  return result.count > 0;
}
