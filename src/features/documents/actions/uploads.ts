"use server";

import {
  DocumentIngestionStatus,
  DocumentOrigin,
  DocumentSourceType,
  Prisma,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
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
  isPdfFile,
  maxPdfUploadBytes,
} from "@/src/lib/storage/documents";
import { revalidateDocumentRoutes } from "@/src/features/documents/actions/revalidate";
import { checkRateLimit, rateLimits } from "@/src/server/guards/rate-limit";

export type UploadDocumentFormState = {
  fieldErrors?: {
    title?: string;
    file?: string;
  };
  message?: string;
};

type PdfUploadResult =
  | { status: "invalid"; fieldErrors: NonNullable<UploadDocumentFormState["fieldErrors"]> }
  | { status: "error"; message: string }
  | {
      status: "success";
      documentId: string;
      documentTitle: string;
      /** The file was already in the library, so nothing new was stored. */
      reused: boolean;
    };

/**
 * Re-uploading a file the user already has should reuse that document
 * rather than create a second copy — the same PDF re-attached in chat is
 * the same study material, along with any summary or cards already made
 * from it. A chat attachment is promoted to a library document if the
 * user later uploads it deliberately.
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

  if (
    input.origin === DocumentOrigin.LIBRARY &&
    existing.origin === DocumentOrigin.CHAT_ATTACHMENT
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

async function createPdfDocumentFromUpload(
  formData: FormData,
  origin: DocumentOrigin = DocumentOrigin.LIBRARY,
): Promise<PdfUploadResult> {
  const appUser = await requireOnboardedAppUser();

  // Both upload actions funnel through here, so one check covers the library
  // form and the chat composer. A 20 MB body limit caps one request; this caps
  // how many of them arrive, which is what fills a storage bucket.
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
  const fieldErrors: NonNullable<UploadDocumentFormState["fieldErrors"]> = {};

  if (title.length > 120) {
    fieldErrors.title = "Keep the title under 120 characters.";
  }

  if (!(fileEntry instanceof File) || fileEntry.size === 0) {
    fieldErrors.file = "Choose a PDF file to upload.";
  } else if (!isPdfFile(fileEntry)) {
    fieldErrors.file = "Only PDF uploads are supported in this phase.";
  } else if (fileEntry.size > maxPdfUploadBytes) {
    fieldErrors.file = "Keep the PDF under 20 MB for the current upload pipeline.";
  }

  if (Object.keys(fieldErrors).length > 0 || !(fileEntry instanceof File)) {
    return { status: "invalid", fieldErrors };
  }

  const bytes = new Uint8Array(await fileEntry.arrayBuffer());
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

  // Every provider except Gemini is text-only, so the PDF is converted to
  // structured Markdown now rather than at answer time. Doing it here means
  // a fallback reply is grounded in the same content Gemini would have read.
  const extraction = await extractPdfMarkdown(bytes);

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

export async function uploadPdfDocumentAction(
  _prevState: UploadDocumentFormState,
  formData: FormData,
): Promise<UploadDocumentFormState> {
  const result = await createPdfDocumentFromUpload(formData);

  if (result.status === "invalid") {
    return { fieldErrors: result.fieldErrors };
  }

  if (result.status === "error") {
    return { message: result.message };
  }

  redirect(
    `/documents/${result.documentId}?notice=${result.reused ? "already-in-library" : "uploaded"}`,
  );
}

export type ComposerUploadState = {
  message?: string;
  document?: {
    id: string;
    title: string;
  };
};

export async function uploadPdfForComposerAction(
  _prevState: ComposerUploadState,
  formData: FormData,
): Promise<ComposerUploadState> {
  const result = await createPdfDocumentFromUpload(formData, DocumentOrigin.CHAT_ATTACHMENT);

  if (result.status === "invalid") {
    return {
      message:
        result.fieldErrors.file ?? result.fieldErrors.title ?? "Choose a PDF file to upload.",
    };
  }

  if (result.status === "error") {
    return { message: result.message };
  }

  revalidatePath("/study-partner");

  return { document: { id: result.documentId, title: result.documentTitle } };
}
