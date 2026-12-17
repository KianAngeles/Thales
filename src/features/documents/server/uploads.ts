import "server-only";

import { PDF_SIZE_MESSAGE, PDF_TYPE_MESSAGE } from "@/src/lib/storage/pdf-rules";
import {
  DocumentIngestionStatus,
  DocumentOrigin,
  DocumentSourceType,
  Prisma,
} from "@prisma/client";
import {
  requireOnboardedAppUser,
  requireUser,
} from "@/src/server/auth/session";
import { resolveOwnedCollectionId } from "@/src/features/documents/server/collections";
import { prisma } from "@/src/lib/db/client";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { extractPdfMarkdown } from "@/src/lib/pdf/extraction";
import {
  buildDocumentStoragePath,
  computeFileHash,
  documentStorageBucket,
  getPdfTitleFromFileName,
  getStorageUploadErrorMessage,
  hasPdfSignature,
  isPdfFile,
  maxPdfUploadBytes,
} from "@/src/lib/storage/documents";
import { revalidateDocumentRoutes } from "@/src/features/documents/actions/revalidate";
import { checkRateLimit, rateLimits } from "@/src/server/guards/rate-limit";

// The one PDF upload path: validation, rate limit, hashing, dedupe, storage,
// extraction, and the Document row.
//
// It lives here rather than in `actions/uploads.ts`, where it was written,
// because the Research workspace adds a third caller. Everything exported from
// a `"use server"` module is a public endpoint reachable by direct POST, so
// leaving this there and exporting it would have turned an internal helper
// into one — for the sake of an import. The three thin actions stay in
// `actions/uploads.ts`; this is what they and `research/server/sources.ts`
// share, and there is no second upload pipeline anywhere.

export type PdfUploadFieldErrors = {
  title?: string;
  file?: string;
};

export type PdfUploadResult =
  | { status: "invalid"; fieldErrors: PdfUploadFieldErrors }
  | { status: "error"; message: string }
  | {
      status: "success";
      documentId: string;
      documentTitle: string;
      /** The file was already in the library, so nothing new was stored. */
      reused: boolean;
      /** The PDF's own Title, read only from a file extracted by this upload. */
      embeddedTitle?: string | null;
    };

/**
 * Re-uploading a file the user already has should reuse that document
 * rather than create a second copy — the same PDF re-attached in chat is
 * the same study material, along with any summary or cards already made
 * from it. A hidden copy (chat attachment or research source) is promoted
 * to a library document if the user later uploads it deliberately.
 */
async function findReusableDocument(input: {
  userId: string;
  contentHash: string;
  origin: DocumentOrigin;
  collectionId: string | null;
}) {
  const existing = await prisma.document.findUnique({
    where: {
      userId_contentHash: {
        userId: input.userId,
        contentHash: input.contentHash,
      },
    },
    select: {
      id: true,
      title: true,
      origin: true,
      collectionId: true,
    },
  });

  if (!existing) {
    return null;
  }

  // Any hidden copy (a chat attachment or a research source PDF) joins the
  // Library when the user uploads it there, so it shows and is never treated
  // as removable when the chat or project that brought it in is deleted.
  if (
    input.origin === DocumentOrigin.LIBRARY &&
    existing.origin !== DocumentOrigin.LIBRARY
  ) {
    await prisma.document.update({
      where: { id: existing.id },
      data: { origin: DocumentOrigin.LIBRARY },
    });
  }

  // Filling in a missing collection is a helpful default; moving a document
  // that's already organized somewhere would be surprising, so that's left
  // alone.
  if (!existing.collectionId && input.collectionId) {
    await prisma.document.update({
      where: { id: existing.id },
      data: { collectionId: input.collectionId },
    });
  }

  return existing;
}

export async function createPdfDocumentFromUpload(
  formData: FormData,
  origin: DocumentOrigin = DocumentOrigin.LIBRARY,
): Promise<PdfUploadResult> {
  const appUser = await requireOnboardedAppUser();

  // Every upload funnels through here, so one check covers the library form,
  // the chat composer, and the research source dialog. A 20 MB body limit caps
  // one request; this caps how many of them arrive, which is what fills a
  // storage bucket.
  const limit = await checkRateLimit(rateLimits.upload, appUser.id);

  if (!limit.ok) {
    return {
      status: "error",
      message: "Too many uploads at once. Wait a few minutes and try again.",
    };
  }

  const authUser = await requireUser();
  const title = String(formData.get("title") ?? "").trim();
  const requestedCollectionId = String(formData.get("collectionId") ?? "").trim() || null;
  const collectionId = await resolveOwnedCollectionId(appUser.id, requestedCollectionId);
  const fileEntry = formData.get("file");
  const fieldErrors: PdfUploadFieldErrors = {};

  if (title.length > 120) {
    fieldErrors.title = "Keep the title under 120 characters.";
  }

  if (!(fileEntry instanceof File) || fileEntry.size === 0) {
    fieldErrors.file = "Choose a PDF file to upload.";
  } else if (!isPdfFile(fileEntry)) {
    fieldErrors.file = PDF_TYPE_MESSAGE;
  } else if (fileEntry.size > maxPdfUploadBytes) {
    fieldErrors.file = PDF_SIZE_MESSAGE;
  }

  if (Object.keys(fieldErrors).length > 0 || !(fileEntry instanceof File)) {
    return { status: "invalid", fieldErrors };
  }

  const bytes = new Uint8Array(await fileEntry.arrayBuffer());

  if (!hasPdfSignature(bytes)) {
    return {
      status: "invalid",
      fieldErrors: { file: "This file is not a valid PDF." },
    };
  }

  const contentHash = computeFileHash(bytes);

  // Checked before anything is written, so a duplicate costs no storage
  // object and leaves nothing to roll back.
  const reusable = await findReusableDocument({
    userId: appUser.id,
    contentHash,
    origin,
    collectionId,
  });

  if (reusable) {
    revalidateDocumentRoutes(reusable.id);

    return {
      status: "success",
      documentId: reusable.id,
      documentTitle: reusable.title,
      reused: true,
    };
  }

  const documentTitle = title || getPdfTitleFromFileName(fileEntry.name);
  const storagePath = buildDocumentStoragePath(authUser.id, fileEntry.name);

  // Parse before storage. Malformed and pathological files therefore leave
  // no object behind when validation fails or a budget expires.
  const extraction = await extractPdfMarkdown(bytes);

  if (extraction.status === "FAILED") {
    return {
      status: "invalid",
      fieldErrors: {
        file:
          extraction.failureReason === "invalid"
            ? "This PDF is malformed or could not be read."
            : "This PDF is too complex to process safely. Try a shorter or simplified copy.",
      },
    };
  }

  const supabase = await createServerSupabaseClient();
  const { error: uploadError } = await supabase.storage
    .from(documentStorageBucket)
    .upload(storagePath, fileEntry, {
      cacheControl: "3600",
      contentType: "application/pdf",
      upsert: false,
    });

  if (uploadError) {
    return { status: "error", message: getStorageUploadErrorMessage(uploadError.message) };
  }

  try {
    const document = await prisma.document.create({
      data: {
        title: documentTitle,
        content: "",
        userId: appUser.id,
        collectionId,
        sourceType: DocumentSourceType.PDF,
        ingestionStatus: DocumentIngestionStatus.PENDING,
        origin,
        contentHash,
        extractedText: extraction.markdown || null,
        extractionStatus: extraction.status,
        extractionCharCount: extraction.charCount,
        extractedAt: new Date(),
        storageBucket: documentStorageBucket,
        storagePath,
        originalFileName: fileEntry.name,
        fileMimeType: fileEntry.type || "application/pdf",
        fileSizeBytes: fileEntry.size,
      },
      select: {
        id: true,
        title: true,
      },
    });

    revalidateDocumentRoutes(document.id);

    return {
      status: "success",
      documentId: document.id,
      documentTitle: document.title,
      reused: false,
      embeddedTitle: extraction.embeddedTitle ?? null,
    };
  } catch (error) {
    // Nothing this upload created is worth keeping either way.
    await supabase.storage.from(documentStorageBucket).remove([storagePath]);

    // Two uploads of the same file racing each other: the unique constraint
    // catches the one that lost, and the winner's document is the answer.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const winner = await prisma.document.findUnique({
        where: {
          userId_contentHash: { userId: appUser.id, contentHash },
        },
        select: { id: true, title: true },
      });

      if (winner) {
        revalidateDocumentRoutes(winner.id);

        return {
          status: "success",
          documentId: winner.id,
          documentTitle: winner.title,
          reused: true,
        };
      }
    }

    return {
      status: "error",
      message:
        "The PDF upload succeeded, but the document record could not be created. The file was rolled back.",
    };
  }
}
