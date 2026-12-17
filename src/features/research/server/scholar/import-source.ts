import "server-only";

import { createHash } from "node:crypto";
import { DocumentExtractionStatus, DocumentIngestionStatus, DocumentOrigin, DocumentSourceType, Prisma } from "@prisma/client";
import type { ScholarPdfLink, ScholarResult } from "@/src/features/research/domain/scholar";
import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";
import { deriveAccessTier } from "@/src/features/research/server/access-tier";
import { prisma } from "@/src/lib/db/client";
import { env } from "@/src/lib/config/env";
import { createPdfDocumentFromUpload } from "@/src/features/documents/server/uploads";
import { isReusableLicence, licenceNameFromUrl, MAX_PDF_ATTEMPTS, PDF_SAVED_WITHOUT_TEXT } from "@/src/features/research/domain/scholar-pdf";
import { createLogger } from "@/src/lib/logger";
import { matchScholarSource } from "./dedup";
import { fetchScholarPdf, PDF_FETCH_TIMEOUT_MS, ScholarPdfError } from "./pdf-fetch";
import { fetchEuropePmcText } from "./europe-pmc";

/** One paper's links share this much download time, so one add can't stall for a minute. */
const PDF_PAPER_BUDGET_MS = 30_000;

const log = createLogger("research.scholar");

const matchingFields = {
  id: true, title: true, doi: true, year: true, externalSource: true, externalId: true, access: true,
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

export type OpenAccessPdfSave =
  | { saved: true; host: string; message: string | null }
  | { saved: false; message: string };

/**
 * Try each link in turn, stopping at the first PDF that saves. A refusal (a
 * 403, a login page, too many redirects) just moves on to the next link; we
 * never retry or dress the request up as a browser. `message` on a save is
 * null for readable text, or says the PDF is a scan.
 */
export async function attachOpenAccessPdf(
  userId: string, projectId: string, sourceId: string, result: ScholarResult, links: readonly ScholarPdfLink[],
): Promise<OpenAccessPdfSave> {
  if (!env.scholarContactEmail) return { saved: false, message: "Automatic PDF download is unavailable. You can still upload a copy." };
  let message = "The PDF could not be obtained. You can still upload a copy.";
  const tries = links.slice(0, MAX_PDF_ATTEMPTS);
  const deadline = Date.now() + PDF_PAPER_BUDGET_MS;
  // Host, try and our own error text go in the message: the dev log drops context objects.
  const failed = (host: string, index: number, reason: string) =>
    log.info(`open-access PDF link failed: ${host} (try ${index + 1} of ${tries.length}): ${reason}`);
  for (const [index, link] of tries.entries()) {
    const host = new URL(link.url).hostname;
    const left = deadline - Date.now();
    if (left <= 1_000) break;
    let bytes;
    try {
      bytes = await fetchScholarPdf(link.url, env.scholarContactEmail, link.license, Math.min(PDF_FETCH_TIMEOUT_MS, left));
    } catch (error) {
      message = error instanceof ScholarPdfError ? error.message : "The PDF could not be obtained. You can still upload a copy.";
      failed(host, index, message);
      continue;
    }
    const data = new FormData();
    data.set("file", new File([bytes], "scholarly-paper.pdf", { type: "application/pdf" }));
    data.set("title", result.title.slice(0, 120));
    const stored = await createPdfDocumentFromUpload(data, DocumentOrigin.RESEARCH_SOURCE);
    // An upload or storage error (rate limit, storage down) would fail for every
    // copy, so stop; a file that is not a usable PDF may have a better copy elsewhere.
    if (stored.status === "error") {
      failed(host, index, stored.message);
      return { saved: false, message: stored.message };
    }
    if (stored.status === "invalid") {
      message = stored.fieldErrors.file ?? "The retrieved PDF could not be processed.";
      failed(host, index, message);
      continue;
    }
    const access = await attachScholarDocument(userId, projectId, sourceId, stored.documentId);
    if (!access) return { saved: false, message: "The PDF could not be linked to this source." };
    log.info(`open-access PDF saved: ${host} (try ${index + 1} of ${tries.length})`);
    return { saved: true, host, message: access === "FULL_TEXT" ? null : PDF_SAVED_WITHOUT_TEXT };
  }
  return { saved: false, message };
}

/**
 * Europe PMC's full text for an open access article, stored as the source's
 * full text the way an extracted PDF is: a hidden RESEARCH_SOURCE document with
 * READY extracted text, linked through attachScholarDocument, so reading,
 * section references and the reading quote treat it the same. There is no file;
 * the source page shows the text instead of a PDF viewer. The caller has
 * already checked that the article is in the open access subset under a
 * licence that allows a copy.
 */
export async function attachEuropePmcText(
  userId: string, projectId: string, sourceId: string, result: ScholarResult, pmcid: string,
): Promise<{ saved: true } | { saved: false; message: string }> {
  const fetched = await fetchEuropePmcText(pmcid);
  if (!fetched) return { saved: false, message: "The full text could not be obtained." };
  // The search licence was checked by the caller; the article's own licence must
  // allow a copy too, and the stricter of the two wins. Nothing is written
  // otherwise, so the PDF links are tried.
  const ownLicence = fetched.licenseUrl ? licenceNameFromUrl(fetched.licenseUrl) : null;
  if (!fetched.licenseUrl || !ownLicence) {
    return { saved: false, message: "The article's own licence does not allow a copy." };
  }
  const body = fetched.text;
  // Attribution travels with the text, as Creative Commons asks: source,
  // authors, the article's own licence (named as its link names it, not as the
  // search reported it), and that this copy was converted.
  const escape = (value: string) => value.replace(/[\\`*_[\]]/g, "\\$&");
  const names = result.authors.map((author) => [author.given, author.family].filter(Boolean).join(" ")).filter(Boolean);
  const by = names.length ? `By ${escape(names.slice(0, 3).join(", "))}${names.length > 3 ? " et al." : "."} ` : "";
  const licence = `[${escape(ownLicence)}](${fetched.licenseUrl})`;
  const credit = `_Full text from Europe PMC (${pmcid}). ${by}Licence: ${licence}. Converted to text; reference list and figures omitted._`;
  const lines = body.split("\n");
  const text = lines[0]?.startsWith("# ") ? [lines[0], "", credit, ...lines.slice(1)].join("\n") : credit + "\n\n" + body;
  const contentHash = "europepmc:" + createHash("sha256").update(text).digest("hex");
  const find = () => prisma.document.findUnique({
    where: { userId_contentHash: { userId, contentHash } }, select: { id: true },
  });
  let document = await find();
  if (!document) {
    try {
      document = await prisma.document.create({
        data: {
          userId,
          title: result.title.slice(0, 120),
          content: "",
          sourceType: DocumentSourceType.MANUAL,
          ingestionStatus: DocumentIngestionStatus.READY,
          origin: DocumentOrigin.RESEARCH_SOURCE,
          contentHash,
          extractedText: text,
          extractionStatus: DocumentExtractionStatus.READY,
          extractionCharCount: text.length,
          extractedAt: new Date(),
          originalFileName: `${pmcid} (Europe PMC)`,
        },
        select: { id: true },
      });
    } catch (error) {
      // The same article saved at the same moment for another source: use that row.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      document = await find();
      if (!document) throw error;
    }
  }
  const access = await attachScholarDocument(userId, projectId, sourceId, document.id);
  if (!access) return { saved: false, message: "The full text could not be linked to this source." };
  log.info(`europe pmc full text saved: ${pmcid}`);
  return { saved: true };
}
