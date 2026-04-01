"use server";

import {
  DocumentIngestionStatus,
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

export async function uploadPdfDocumentAction(
  _prevState: UploadDocumentFormState,
  formData: FormData,
): Promise<UploadDocumentFormState> {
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
    return { fieldErrors };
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
    return {
      message: getStorageUploadErrorMessage(uploadError.message),
    };
  }

  let documentId: string;

  try {
    const document = await prisma.document.create({
      data: {
        title: documentTitle,
        content: "",
        userId: appUser.id,
        sourceType: DocumentSourceType.PDF,
        ingestionStatus: DocumentIngestionStatus.PENDING,
        storageBucket: documentStorageBucket,
        storagePath,
        originalFileName: fileEntry.name,
        fileMimeType: fileEntry.type || "application/pdf",
        fileSizeBytes: fileEntry.size,
      },
      select: {
        id: true,
      },
    });

    documentId = document.id;
  } catch {
    await supabase.storage.from(documentStorageBucket).remove([storagePath]);

    return {
      message:
        "The PDF upload succeeded, but the document record could not be created. The file was rolled back.",
    };
  }

  revalidateDocumentRoutes(documentId);
  redirect(`/documents/${documentId}?notice=uploaded`);
}
