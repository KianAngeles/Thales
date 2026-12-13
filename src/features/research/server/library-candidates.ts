import "server-only";

import { Prisma } from "@prisma/client";
import type { LibraryCandidate } from "@/src/features/research/domain/library-match";
import { prisma } from "@/src/lib/db/client";

/**
 * The student's own readable Library documents. Only the opening of the text
 * is read: never the whole of a long PDF.
 */
export async function listLibraryCandidates(userId: string): Promise<LibraryCandidate[]> {
  return prisma.$queryRaw<LibraryCandidate[]>`
    SELECT "id", "title", "createdAt", left("extractedText", 4000) AS "opening"
    FROM "Document"
    WHERE "userId" = ${userId}
      AND "origin" IN ('LIBRARY', 'CHAT_ATTACHMENT')
      AND "extractionStatus" = 'READY'
      AND "extractedText" IS NOT NULL
    ORDER BY "createdAt" DESC, "id" DESC`;
}

/** Openings of the named documents that are still the user's Library. A missing id means removed. */
export async function readLibraryOpenings(userId: string, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.$queryRaw<{ id: string; opening: string | null }[]>`
    SELECT "id", left("extractedText", 4000) AS "opening"
    FROM "Document"
    WHERE "userId" = ${userId}
      AND "origin" IN ('LIBRARY', 'CHAT_ATTACHMENT')
      AND "id" IN (${Prisma.join([...ids])})`;
  return new Map(rows.map((row) => [row.id, row.opening ?? ""]));
}
