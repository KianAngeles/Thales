/** What one student may keep in storage: saved PDFs and uploads in progress. */
export const MAX_STUDENT_STORAGE_BYTES = 100 * 1024 * 1024;

export const STORAGE_FULL_MESSAGE =
  "Your storage is full (100 MB). Delete a PDF you no longer need, then try again.";

const MB = 1024 * 1024;

/** "42 of 100 MB used". Rounded up, so a small file never reads as nothing. */
export function formatStorageUsed(bytes: number) {
  return `${Math.ceil(bytes / MB)} of ${MAX_STUDENT_STORAGE_BYTES / MB} MB used`;
}
