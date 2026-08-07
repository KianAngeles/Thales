"use server";

import {
  DocumentIngestionStatus,
  DocumentOrigin,
  DocumentSourceType,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  requireOnboardedAppUser,
  requireUser,
} from "@/app/_lib/auth/session";
import { prisma } from "@/app/_lib/prisma";
import { createServerSupabaseClient } from "@/app/_lib/supabase/server";
import { extractPdfMarkdown } from "@/app/_lib/pdf-extraction";
import {
  buildDocumentStoragePath,
  documentStorageBucket,
  getPdfTitleFromFileName,
  getStorageUploadErrorMessage,
  isPdfFile,
  maxPdfUploadBytes,
} from "@/app/_lib/uploads";

export type UploadDocumentFormState = {
  fieldErrors?: {
    title?: string;
    file?: string;
  };
  message?: string;
};

function revalidateDocumentRoutes(documentId?: string) {
  revalidatePath("/documents");
  revalidatePath("/dashboard");

  if (documentId) {
    revalidatePath(`/documents/${documentId}`);
  }
}

type PdfUploadResult =
  | { status: "invalid"; fieldErrors: NonNullable<UploadDocumentFormState["fieldErrors"]> }
  | { status: "error"; message: string }
  | { status: "success"; documentId: string; documentTitle: string };

async function createPdfDocumentFromUpload(
  formData: FormData,
  origin: DocumentOrigin = DocumentOrigin.LIBRARY,
): Promise<PdfUploadResult> {
  const appUser = await requireOnboardedAppUser();
  const authUser = await requireUser();
  const title = String(formData.get("title") ?? "").trim();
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
  const extraction = await extractPdfMarkdown(
    new Uint8Array(await fileEntry.arrayBuffer()),
  );

  try {
    const document = await prisma.document.create({
      data: {
        title: documentTitle,
        content: "",
        userId: appUser.id,
        sourceType: DocumentSourceType.PDF,
        ingestionStatus: DocumentIngestionStatus.PENDING,
        origin,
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

    return { status: "success", documentId: document.id, documentTitle: document.title };
  } catch {
    await supabase.storage.from(documentStorageBucket).remove([storagePath]);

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

  redirect(`/documents/${result.documentId}?notice=uploaded`);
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
