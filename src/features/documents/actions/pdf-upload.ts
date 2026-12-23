"use server";

import { startPdfUpload } from "@/src/features/documents/server/pending-uploads";

/** Ask for a one-time address to send one PDF to. */
export async function startPdfUploadAction(input: {
  name: string;
  size: number;
}): Promise<{ uploadId: string; url: string } | { message: string }> {
  return startPdfUpload(input);
}
