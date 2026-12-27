import "server-only";

import { DocumentExtractionStatus } from "@prisma/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { StudyPartnerDocumentContext } from "@/src/features/study-partner/server/chain";
import { extractPdfMarkdown } from "@/src/lib/pdf/extraction";
import { toPageCount } from "@/src/lib/pdf/page-count";
import { prisma } from "@/src/lib/db/client";

// Shared by the streaming route and the server action so both build the
// exact same grounding for a chat turn: the raw PDF for Gemini, plus the
// stored Markdown extraction that the text-only fallbacks read instead.

export const documentGroundingSelect = {
  id: true,
  title: true,
  content: true,
  storageBucket: true,
  storagePath: true,
  originalFileName: true,
  fileMimeType: true,
  extractedText: true,
  extractionStatus: true,
  pageCount: true,
  summary: {
    select: {
      content: true,
    },
  },
} as const;

type DocumentGroundingRecord = {
  id: string;
  title: string;
  content: string;
  storageBucket: string | null;
  storagePath: string | null;
  originalFileName: string | null;
  fileMimeType: string | null;
  extractedText: string | null;
  extractionStatus: DocumentExtractionStatus;
  pageCount: number | null;
  summary: { content: string } | null;
};

type ExtractionRecord = Pick<
  DocumentGroundingRecord,
  "id" | "storageBucket" | "storagePath" | "extractedText" | "extractionStatus" | "pageCount"
>;

/**
 * A document's stored text extraction, extracting it from the PDF on first
 * use and keeping the result.
 *
 * Split out of `buildDocumentGroundingContext` so the collection path gets
 * the identical lazy backfill without also holding every PDF in memory as
 * base64 — a document still PENDING contributes nothing to grounding, since
 * `resolveFallbackGrounding` only reads `extractedText` once it is READY.
 */
export async function resolveDocumentExtraction(
  document: ExtractionRecord,
  supabase: SupabaseClient,
  knownBytes?: Uint8Array,
): Promise<{
  extractionStatus: DocumentExtractionStatus;
  extractedText: string;
  pageCount: number | null;
}> {
  const stored = {
    pageCount: document.pageCount,
    extractionStatus: document.extractionStatus,
    extractedText: document.extractedText ?? "",
  };

  // Documents uploaded before extraction existed are still PENDING. Extract
  // them the first time they are actually used and keep the result.
  if (stored.extractionStatus !== DocumentExtractionStatus.PENDING) {
    return stored;
  }

  let bytes = knownBytes;

  if (!bytes && document.storageBucket && document.storagePath) {
    const { data, error } = await supabase.storage
      .from(document.storageBucket)
      .download(document.storagePath);

    if (!error && data) {
      bytes = new Uint8Array(await data.arrayBuffer());
    }
  }

  if (!bytes) {
    return stored;
  }

  const extraction = await extractPdfMarkdown(bytes);
  const pageCount = toPageCount(extraction.pageCount);

  await prisma.document
    .update({
      where: { id: document.id },
      data: {
        extractedText: extraction.markdown || null,
        extractionStatus: extraction.status,
        extractionCharCount: extraction.charCount,
        extractedAt: new Date(),
        // Left out when this reading couldn't count them, so a count saved
        // earlier stays.
        ...(pageCount !== null && { pageCount }),
      },
    })
    .catch(() => {
      // A failed backfill write must not take the caller down with it.
    });

  return {
    extractionStatus: extraction.status,
    extractedText: extraction.markdown,
    pageCount: pageCount ?? stored.pageCount,
  };
}

export async function buildDocumentGroundingContext(
  document: DocumentGroundingRecord,
  supabase: SupabaseClient,
): Promise<StudyPartnerDocumentContext> {
  const hasPdfSource = Boolean(document.storageBucket && document.storagePath);

  let file: { mimeType: string; dataBase64: string } | undefined;
  let bytes: Uint8Array | undefined;

  if (document.storageBucket && document.storagePath) {
    const { data, error } = await supabase.storage
      .from(document.storageBucket)
      .download(document.storagePath);

    if (!error && data) {
      const buffer = await data.arrayBuffer();
      bytes = new Uint8Array(buffer);
      file = {
        mimeType: document.fileMimeType || "application/pdf",
        dataBase64: Buffer.from(buffer).toString("base64"),
      };
    }
  }

  const { extractionStatus, extractedText, pageCount } = await resolveDocumentExtraction(
    document,
    supabase,
    bytes,
  );

  return {
    title: document.title,
    notes: document.content,
    summary: document.summary?.content ?? null,
    fileName: document.originalFileName,
    hasPdfSource,
    file,
    pageCount,
    extractionStatus,
    extractedText,
  };
}
