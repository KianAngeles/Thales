import "server-only";

import { DocumentExtractionStatus, DocumentOrigin, Prisma } from "@prisma/client";
import type { ScholarResult } from "@/src/features/research/domain/scholar";
import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";
import { deriveAccessTier } from "@/src/features/research/server/access-tier";
import { prisma } from "@/src/lib/db/client";
import { env } from "@/src/lib/config/env";
import { createPdfDocumentFromUpload } from "@/src/features/documents/server/uploads";
import { PDF_SAVED_WITHOUT_TEXT } from "@/src/features/research/domain/scholar-pdf";
import { matchScholarSource } from "./dedup";
import { fetchScholarPdf, ScholarPdfError } from "./pdf-fetch";

const matchingFields = {
  id: true, title: true, doi: true, year: true, externalSource: true, externalId: true,
} as const;

export async function listScholarMatches(userId: string, projectId: string) {
  return prisma.researchSource.findMany({ where: { userId, projectId }, select: matchingFields });
}

function identity(result: ScholarResult) {
  return { ...result, externalSource: result.provider };
}

export function existingScholarMatch<T extends Awaited<ReturnType<typeof listScholarMatches>>[number]>(
  result: ScholarResult, existing: readonly T[],
) {
  return matchScholarSource(identity(result), existing);
}

export async function importScholarSource(userId: string, projectId: string, result: ScholarResult, acceptSimilar: boolean) {
  const where = { userId, projectId };
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await prisma.researchSource.findMany({ where, select: { ...matchingFields, position: true } });
    const match = existingScholarMatch(result, existing);
    if (match && (match.kind !== "similar" || !acceptSimilar)) {
      return { status: match.kind === "similar" ? "similar" as const : "duplicate" as const, source: match.source };
    }
    if (existing.length >= MAX_SOURCES_PER_PROJECT) return { status: "cap" as const };

    try {
      const source = await prisma.researchSource.create({
        data: {
          ...where,
          position: Math.max(-1, ...existing.map(({ position }) => position)) + 1,
          origin: "DISCOVERED",
          title: result.title,
          authors: result.authors,
          year: result.year,
          publication: result.publication,
          publisher: result.publisher,
          volume: result.volume,
          issue: result.issue,
          pages: result.pages,
          url: result.landingUrl,
          doi: result.doi,
          abstract: result.abstract,
          metadataVerified: true,
          externalSource: result.provider,
          externalId: result.externalId,
          externalFetchedAt: new Date(),
          access: deriveAccessTier({ documentId: null, extractionStatus: null, abstract: result.abstract }),
        },
        select: { id: true, access: true },
      });
      return { status: "added" as const, source };
    } catch (error) {
      // Concurrent appends contend on the unique project position. Recheck
      // duplicates and the cap against the winner before choosing a new slot.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002" || attempt === 2) throw error;
    }
  }
  throw new Error("Scholar source append could not complete");
}

export async function attachScholarDocument(userId: string, projectId: string, sourceId: string, documentId: string) {
  const [source, document, other] = await Promise.all([
    prisma.researchSource.findFirst({
      where: { id: sourceId, userId, projectId },
      select: { abstract: true, documentId: true, document: { select: { extractionStatus: true } } },
    }),
    prisma.document.findFirst({ where: { id: documentId, userId }, select: { extractionStatus: true } }),
    prisma.researchSource.findFirst({ where: { id: { not: sourceId }, userId, projectId, documentId }, select: { id: true } }),
  ]);
  if (!source || !document || other) return null;
  if (source.document?.extractionStatus === DocumentExtractionStatus.READY && source.documentId !== documentId) return null;
  const access = deriveAccessTier({ documentId, extractionStatus: document.extractionStatus, abstract: source.abstract });
  const updated = await prisma.researchSource.updateMany({
    where: { id: sourceId, userId, projectId, documentId: source.documentId },
    data: { documentId, access },
  });
  return updated.count ? access : null;
}

export async function attachOpenAccessPdf(userId: string, projectId: string, sourceId: string, result: ScholarResult) {
  if (!result.pdfUrl || !env.scholarContactEmail) return "Automatic PDF download is unavailable. You can still upload a copy.";
  let bytes;
  try {
    bytes = await fetchScholarPdf(result.pdfUrl, env.scholarContactEmail, result.pdfReuseLicense);
  } catch (error) {
    return error instanceof ScholarPdfError ? error.message : "The PDF could not be obtained. You can still upload a copy.";
  }
  const data = new FormData();
  data.set("file", new File([bytes], "scholarly-paper.pdf", { type: "application/pdf" }));
  data.set("title", result.title.slice(0, 120));
  const stored = await createPdfDocumentFromUpload(data, DocumentOrigin.RESEARCH_SOURCE);
  if (stored.status === "error") return stored.message;
  if (stored.status === "invalid") return stored.fieldErrors.file ?? "The retrieved PDF could not be processed.";
  const access = await attachScholarDocument(userId, projectId, sourceId, stored.documentId);
  return access === "FULL_TEXT" ? null : access ? PDF_SAVED_WITHOUT_TEXT : "The PDF could not be linked to this source.";
}
