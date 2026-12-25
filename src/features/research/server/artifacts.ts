import "server-only";

import { Prisma, ResearchArtifactKind, type AiProvider } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";

// Reading and writing the generated artifacts.
//
// Every query filters `userId` **directly**, never through the project
// relation. R3 is the first phase where a record is reached through a project,
// and `project: { userId }` asks whether the *project* is the caller's rather
// than whether the *artifact* is — correct today and wrong the moment anything
// can move between projects.

const artifactSelect = {
  id: true,
  kind: true,
  content: true,
  model: true,
  provider: true,
  wasBackup: true,
  degradedGrounding: true,
  generationCount: true,
  editedAt: true,
  sourceIds: true,
  createdAt: true,
  updatedAt: true,
  projectId: true,
} as const;

export type ResearchArtifactRow = Prisma.ResearchArtifactGetPayload<{
  select: typeof artifactSelect;
}>;

export async function listArtifacts(userId: string, projectId: string) {
  return prisma.researchArtifact.findMany({
    where: { projectId, userId },
    select: artifactSelect,
  });
}

export async function getArtifact(
  userId: string,
  projectId: string,
  kind: ResearchArtifactKind,
) {
  return prisma.researchArtifact.findFirst({
    where: { projectId, userId, kind },
    select: artifactSelect,
  });
}

export type ArtifactWrite = {
  kind: ResearchArtifactKind;
  content: Prisma.InputJsonValue;
  model: string;
  provider: AiProvider;
  /** Not the AI the student had chosen. Left out, nothing is recorded. */
  wasBackup?: boolean;
  degradedGrounding: boolean;
  sourceIds: string[];
};

/**
 * Write all artifacts from one generation run atomically.
 *
 * The array form of `$transaction`, per data-model.md §7: the pooler makes the
 * interactive callback form unsafe, and this is a batched statement set rather
 * than a session. A regeneration overwrites in place —
 * `@@unique([projectId, kind])` gives one live artifact of each kind, the same
 * one-per-parent rule Summary and QuizSet already follow.
 *
 * `editedAt` is cleared and `generationCount` incremented, which is exactly
 * `Summary`'s contract: a regeneration is not a hand edit, and the marker
 * saying a human corrected the text must not survive the text it described.
 */
export async function saveResearchArtifacts(
  userId: string,
  projectId: string,
  writes: ArtifactWrite[],
  notNewerThan?: Date,
): Promise<void> {
  await prisma.$transaction(
    writes.map((write) =>
      prisma.researchArtifact.upsert({
        where: {
          projectId_kind: { projectId, kind: write.kind },
          userId,
          // A slower generation must not replace results saved by a newer run.
          ...(notNewerThan ? { updatedAt: { lte: notNewerThan } } : {}),
        },
        create: {
          projectId,
          userId,
          kind: write.kind,
          content: write.content,
          model: write.model,
          provider: write.provider,
          wasBackup: write.wasBackup ?? null,
          degradedGrounding: write.degradedGrounding,
          sourceIds: write.sourceIds,
        },
        update: {
          content: write.content,
          model: write.model,
          provider: write.provider,
          wasBackup: write.wasBackup ?? null,
          degradedGrounding: write.degradedGrounding,
          sourceIds: write.sourceIds,
          generationCount: { increment: 1 },
          editedAt: null,
        },
      }),
    ),
  );
}

export const saveSynthesisArtifacts = saveResearchArtifacts;

/**
 * A hand-corrected artifact.
 *
 * `updateMany` rather than `update`, for the reason every owned write in this
 * codebase gives: the unique-argument form takes only the id, so scoping to
 * the caller would need a separate read and a read-then-write is a hole.
 *
 * `sourceIds` is deliberately untouched — it records what the artifact was
 * *built from*, and editing the prose does not change that. Rewriting it here
 * would quietly clear a staleness banner the student never resolved.
 */
export async function updateArtifactContent(
  userId: string,
  artifactId: string,
  content: Prisma.InputJsonValue,
): Promise<boolean> {
  const result = await prisma.researchArtifact.updateMany({
    where: { id: artifactId, userId },
    data: { content, editedAt: new Date() },
  });

  return result.count > 0;
}
