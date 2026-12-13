import "server-only";

import { DocumentExtractionStatus } from "@prisma/client";
import { readUploadedDoi } from "@/src/features/research/domain/uploaded-doi";
import { placeLibraryDocument, readLibraryOpenings, readSourcesForLibrary } from "@/src/features/research/server/library-candidates";
import { findScholarIdentifier } from "@/src/features/research/server/scholar/discovery";
import { attachScholarDocument } from "@/src/features/research/server/scholar/import-source";
import { createSourceFromDocument } from "@/src/features/research/server/sources";
import { prisma } from "@/src/lib/db/client";

export type LibraryAddResult =
  | { status: "added" | "merged"; sourceId: string }
  | { status: "already"; sourceId: string }
  | { status: "cap" | "unknown" | "still-reading" };

/**
 * Adds one of the student's Library PDFs to a project as a source. Free: no
 * model and no credits. The citation comes from the document title, or from the
 * free DOI lookup when the opening prints a single DOI, and is never marked
 * verified. The document keeps its own origin and stays in the Library.
 */
export async function addLibrarySource(userId: string, projectId: string, documentId: string): Promise<LibraryAddResult> {
  const document = await prisma.document.findFirst({
    where: { id: documentId, userId, origin: { in: ["LIBRARY", "CHAT_ATTACHMENT"] }, sourceType: "PDF" },
    select: { id: true, title: true, extractionStatus: true },
  });
  if (!document) return { status: "unknown" };
  if (document.extractionStatus === DocumentExtractionStatus.PENDING) return { status: "still-reading" };
  if (document.extractionStatus === DocumentExtractionStatus.FAILED) return { status: "unknown" };

  const doi = readUploadedDoi((await readLibraryOpenings(userId, [documentId])).get(documentId));
  const sources = await readSourcesForLibrary(userId, projectId, [documentId], doi ? [doi] : []);
  const placed = placeLibraryDocument(sources, documentId, doi);
  if (placed?.state === "in-project") return { status: "already", sourceId: placed.sourceId };
  if (placed) {
    const access = await attachScholarDocument(userId, projectId, placed.sourceId, documentId);
    return access ? { status: "merged", sourceId: placed.sourceId } : { status: "already", sourceId: placed.sourceId };
  }

  const created = await createSourceFromDocument(userId, {
    projectId, documentId, title: document.title, extractionStatus: document.extractionStatus,
  });
  if (!created.ok) return created.reason === "cap" ? { status: "cap" } : { status: "already", sourceId: created.sourceId };
  if (doi) await fillFromLookup(userId, created.id, doi);
  return { status: "added", sourceId: created.id };
}

/** Always keeps the DOI; the free lookup fills the rest when it answers, and a failure leaves the document title. */
async function fillFromLookup(userId: string, sourceId: string, doi: string) {
  let found: Awaited<ReturnType<typeof findScholarIdentifier>> | null = null;
  try {
    found = await findScholarIdentifier(doi);
  } catch {
    found = null;
  }
  const looked = found?.kind === "found" ? found.result : null;
  await prisma.researchSource.updateMany({
    where: { id: sourceId, userId },
    data: looked
      ? {
        doi, title: looked.title, authors: looked.authors, year: looked.year, publication: looked.publication,
        publisher: looked.publisher, volume: looked.volume, issue: looked.issue, pages: looked.pages,
        url: looked.landingUrl, metadataVerified: false,
      }
      : { doi },
  });
}
