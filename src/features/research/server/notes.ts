import "server-only";

import { prisma } from "@/src/lib/db/client";
import type { NoteInput } from "@/src/features/research/domain/schemas";

// Notes: quotations, paraphrases, ideas, gaps, questions.
//
// Every `where` filters `userId` on the note row itself. The nested case is
// the reason that is worth saying twice: a note can be reached through its
// source, and `source: { userId }` would read naturally, pass a
// result-shaped assertion, and answer the wrong question — whether the
// *source* is the caller's, rather than whether the note is.

const noteSelect = {
  id: true,
  kind: true,
  content: true,
  pageRef: true,
  themeTag: true,
  position: true,
  sourceId: true,
  /// R4. Which outline section the note is filed under, or null for the
  /// project-level list. Selected so the Outline tab can show a section's notes
  /// without a second query.
  sectionId: true,
  createdAt: true,
  updatedAt: true,
} as const;

export async function listNotes(userId: string, projectId: string) {
  return prisma.researchNote.findMany({
    where: { projectId, userId },
    orderBy: { createdAt: "desc" },
    select: noteSelect,
  });
}

/** The notes hanging off one source, for the source detail route. */
export async function listNotesForSource(userId: string, sourceId: string) {
  return prisma.researchNote.findMany({
    where: { sourceId, userId },
    orderBy: { createdAt: "desc" },
    select: noteSelect,
  });
}

export async function getOwnedNote(userId: string, noteId: string) {
  return prisma.researchNote.findFirst({
    where: { id: noteId, userId },
    select: noteSelect,
  });
}

/**
 * The source a note claims to be about, if the caller really owns it in this
 * project — and null otherwise.
 *
 * This is the check the note schema cannot make. zod sees a non-empty string;
 * whether that id names a source belonging to this student, in the project
 * they are writing into, is a database question. Without it a forged
 * `sourceId` hangs a note off a stranger's paper, and the note itself would be
 * perfectly well-formed and correctly owner-scoped.
 *
 * `projectId` is in the filter as well as `userId`: a source the caller owns
 * but in a different project would otherwise attach a quotation to a paper
 * that is not in this project's reference list.
 */
export async function resolveNoteSource(
  userId: string,
  projectId: string,
  sourceId: string | undefined | null,
): Promise<{ id: string; projectId: string } | null> {
  if (!sourceId) {
    return null;
  }

  return prisma.researchSource.findFirst({
    where: { id: sourceId, projectId, userId },
    select: { id: true, projectId: true },
  });
}

async function nextPosition(userId: string, projectId: string) {
  const result = await prisma.researchNote.aggregate({
    where: { projectId, userId },
    _max: { position: true },
  });

  return (result._max.position ?? -1) + 1;
}

export type CreateNoteRecord = Omit<NoteInput, "sourceId"> & {
  /** Already resolved by `resolveNoteSource`, never taken from the form. */
  sourceId: string | null;
};

export async function createNote(
  userId: string,
  projectId: string,
  input: CreateNoteRecord,
) {
  return prisma.researchNote.create({
    data: {
      projectId,
      userId,
      kind: input.kind,
      content: input.content,
      pageRef: input.pageRef,
      themeTag: input.themeTag,
      sourceId: input.sourceId,
      position: await nextPosition(userId, projectId),
    },
    select: { id: true },
  });
}

export async function updateNote(
  userId: string,
  noteId: string,
  input: Pick<NoteInput, "kind" | "content" | "pageRef" | "themeTag">,
): Promise<boolean> {
  const result = await prisma.researchNote.updateMany({
    where: { id: noteId, userId },
    data: {
      kind: input.kind,
      content: input.content,
      pageRef: input.pageRef,
      themeTag: input.themeTag,
    },
  });

  return result.count > 0;
}

export async function deleteNote(
  userId: string,
  noteId: string,
): Promise<boolean> {
  const result = await prisma.researchNote.deleteMany({
    where: { id: noteId, userId },
  });

  return result.count > 0;
}
