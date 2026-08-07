import { DocumentExtractionStatus } from "@prisma/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { StudyPartnerDocumentContext } from "@/app/_lib/ai/study-partner-chain";
import { extractPdfMarkdown } from "@/app/_lib/pdf-extraction";
import { prisma } from "@/app/_lib/prisma";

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
  summary: { content: string } | null;
};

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

  let extractionStatus = document.extractionStatus;
  let extractedText = document.extractedText ?? "";

  // Documents uploaded before extraction existed are still PENDING. Extract
  // them the first time they are used in a chat and keep the result.
  if (extractionStatus === DocumentExtractionStatus.PENDING && bytes) {
    const extraction = await extractPdfMarkdown(bytes);

    extractionStatus = extraction.status;
    extractedText = extraction.markdown;

    await prisma.document
      .update({
        where: { id: document.id },
        data: {
          extractedText: extraction.markdown || null,
          extractionStatus: extraction.status,
          extractionCharCount: extraction.charCount,
          extractedAt: new Date(),
        },
      })
      .catch(() => {
        // A failed backfill write must not take the chat turn down with it.
      });
  }

  return {
    title: document.title,
    notes: document.content,
    summary: document.summary?.content ?? null,
    fileName: document.originalFileName,
    hasPdfSource,
    file,
    extractionStatus,
    extractedText,
  };
}
