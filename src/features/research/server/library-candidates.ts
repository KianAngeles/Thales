import "server-only";

import { Prisma } from "@prisma/client";
import type { LibraryCandidate } from "@/src/features/research/domain/library-match";
import { normalizeDoi } from "@/src/features/research/server/scholar/normalize";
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
      AND "sourceType" = 'PDF'
      AND "origin" IN ('LIBRARY', 'CHAT_ATTACHMENT')
      AND "extractionStatus" = 'READY'
      AND "extractedText" IS NOT NULL
    ORDER BY "createdAt" DESC, "id" DESC`;
}

export type LibraryPickerRow = {
  id: string; title: string; createdAt: Date; extractionStatus: "READY" | "INSUFFICIENT" | "PENDING"; opening: string | null;
};

/**
 * Every uploaded PDF the picker may show, newest first. The opening (never the
 * whole text) is read only for READY documents, which are the only ones that
 * can be tagged.
 */
export function listLibraryForPicker(userId: string): Promise<LibraryPickerRow[]> {
  return prisma.$queryRaw<LibraryPickerRow[]>`
    SELECT "id", "title", "createdAt", "extractionStatus",
      CASE WHEN "extractionStatus" = 'READY' THEN left("extractedText", 4000) ELSE NULL END AS "opening"
    FROM "Document"
    WHERE "userId" = ${userId}
      AND "sourceType" = 'PDF'
      AND "origin" IN ('LIBRARY', 'CHAT_ATTACHMENT')
      AND "extractionStatus" IN ('READY', 'INSUFFICIENT', 'PENDING')
    ORDER BY "createdAt" DESC, "id" DESC`;
}

/** Opening and added-date of the named documents that are still the user's Library. A missing id means removed. */
export async function readLibraryDocuments(
  userId: string, ids: readonly string[],
): Promise<Map<string, { opening: string; createdAt: Date }>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.$queryRaw<{ id: string; opening: string | null; createdAt: Date }[]>`
    SELECT "id", "createdAt", left("extractedText", 4000) AS "opening"
    FROM "Document"
    WHERE "userId" = ${userId}
      AND "sourceType" = 'PDF'
      AND "origin" IN ('LIBRARY', 'CHAT_ATTACHMENT')
      AND "id" IN (${Prisma.join([...ids])})`;
  return new Map(rows.map((row) => [row.id, { opening: row.opening ?? "", createdAt: row.createdAt }]));
}

/** Openings of the named documents that are still the user's Library. A missing id means removed. */
export async function readLibraryOpenings(userId: string, ids: readonly string[]): Promise<Map<string, string>> {
  const documents = await readLibraryDocuments(userId, ids);
  return new Map([...documents].map(([id, document]) => [id, document.opening]));
}

type ProjectSourceRow = {
  id: string;
  documentId: string | null;
  doi: string | null;
  origin: string;
  document: { extractionStatus: string } | null;
};

/**
 * The project's sources that could be the same paper as these Library
 * documents: those holding one of them, and every source with a DOI. A DOI
 * typed by hand is stored as typed ("https://doi.org/10.1/X"), so DOIs are
 * compared after normalising in placeLibraryDocument, not in the query. A
 * project holds at most MAX_SOURCES_PER_PROJECT sources.
 */
export function readSourcesForLibrary(
  userId: string, projectId: string, documentIds: readonly string[], dois: readonly string[],
): Promise<ProjectSourceRow[]> {
  return prisma.researchSource.findMany({
    where: {
      userId, projectId,
      OR: [{ documentId: { in: [...documentIds] } }, ...(dois.length ? [{ doi: { not: null } }] : [])],
    },
    select: { id: true, documentId: true, doi: true, origin: true, document: { select: { extractionStatus: true } } },
  });
}

/**
 * Where a Library document stands in a project. The one rule behind both the
 * card's live state and adding, so the two cannot drift:
 * - a source holding this document, or any other same-DOI source that is not
 *   mergeable: "in-project" (nothing to add);
 * - a same-DOI source with no readable document of its own (none, a scan or a
 *   failed read; discovered or typed in by hand): "mergeable", so adding
 *   attaches the document to it;
 * - otherwise null: addable as a new source.
 */
export function placeLibraryDocument(
  sources: readonly ProjectSourceRow[], documentId: string, doi: string | null,
): { state: "in-project" | "mergeable"; sourceId: string } | null {
  const attached = sources.find((source) => source.documentId === documentId);
  if (attached) return { state: "in-project", sourceId: attached.id };
  const wanted = normalizeDoi(doi);
  const sameDoi = wanted ? sources.filter((source) => normalizeDoi(source.doi) === wanted) : [];
  // Any same-DOI source without a readable PDF of its own (none, a scan, or a
  // failed read) takes this one, as an upload would; attachScholarDocument
  // refuses to replace a READY document.
  const isMergeable = (source: ProjectSourceRow) =>
    source.documentId === null || source.document?.extractionStatus !== "READY";
  const blocking = sameDoi.find((source) => !isMergeable(source));
  if (blocking) return { state: "in-project", sourceId: blocking.id };
  const mergeable = sameDoi[0];
  return mergeable ? { state: "mergeable", sourceId: mergeable.id } : null;
}
