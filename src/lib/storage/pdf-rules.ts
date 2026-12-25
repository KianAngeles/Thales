// Client-safe: the upload's own type and size rules and their messages, so a
// picker or drop target can refuse a file before sending it with the same words
// the server would use. The server still checks everything.

export const maxPdfUploadBytes = 20 * 1024 * 1024;

export const PDF_TYPE_MESSAGE = "Only PDF files can be uploaded.";
export const PDF_SIZE_MESSAGE = "Keep the PDF under 20 MB.";
export const UPLOAD_INTERRUPTED_MESSAGE =
  "The upload was interrupted. Check your connection and try again.";
export const UPLOADS_UNAVAILABLE_MESSAGE =
  "Uploads aren't available right now. Please try again later.";
export const TOO_MANY_PENDING_MESSAGE =
  "You have too many uploads in progress. Wait for one to finish, then try again.";
export const TOO_MANY_UPLOADS_MESSAGE =
  "Too many uploads at once. Wait a few minutes and try again.";

export function isPdfFile(file: File) {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

/** The upload's message for a file it would refuse on type or size, or null. */
export function pdfFileProblem(file: File): string | null {
  if (!isPdfFile(file)) return PDF_TYPE_MESSAGE;
  if (file.size > maxPdfUploadBytes) return PDF_SIZE_MESSAGE;
  return null;
}
