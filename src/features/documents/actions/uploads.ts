"use server";

import { DocumentOrigin } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  finishPdfUpload,
  type PdfUploadFieldErrors,
} from "@/src/features/documents/server/uploads";

// The two upload entry points. The file is already in storage: the form sends
// the id of its pass. The pipeline they share moved to
// `documents/server/uploads.ts` when the Research workspace became a third
// caller: everything exported from a `"use server"` module is a public
// endpoint, and an internal helper should not become one just to be imported.

/** What a form says about an upload. */
function readUpload(formData: FormData) {
  return {
    uploadId: String(formData.get("uploadId") ?? ""),
    title: String(formData.get("title") ?? ""),
    collectionId: String(formData.get("collectionId") ?? "").trim() || null,
  };
}

export type UploadDocumentFormState = {
  fieldErrors?: PdfUploadFieldErrors;
  message?: string;
};

export async function uploadPdfDocumentAction(
  _prevState: UploadDocumentFormState,
  formData: FormData,
): Promise<UploadDocumentFormState> {
  const result = await finishPdfUpload(readUpload(formData));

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
  const result = await finishPdfUpload({
    ...readUpload(formData),
    origin: DocumentOrigin.CHAT_ATTACHMENT,
  });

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
