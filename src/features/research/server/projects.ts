import "server-only";

import { cache } from "react";
import { prisma } from "@/src/lib/db/client";
import { MAX_ACTIVE_RESEARCH_PROJECTS } from "@/src/features/research/domain/limits";
import type {
  ArchiveProjectInput,
  CreateProjectInput,
  DeleteProjectInput,
  RenameProjectInput,
} from "@/src/features/research/domain/schemas";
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
 */
export async function deleteProject(
  userId: string,
  input: DeleteProjectInput,
): Promise<boolean> {
  const result = await prisma.researchProject.deleteMany({
    where: { id: input.projectId, userId },
  });

  return result.count > 0;
}

/**
 * Request-scoped so the workspace shell and its tabs can each ask for the
 * project without issuing the query twice. `cache` compares arguments with
 * `Object.is`, so both are positional primitives — an options object would
 * miss on every call.
 */
export const readOwnedProject = cache(getOwnedProject);
