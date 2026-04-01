import { randomUUID } from "node:crypto";

const defaultStorageBucket = "documents";
const resolvedStorageBucket =
  process.env.SUPABASE_STORAGE_BUCKET?.trim() || defaultStorageBucket;

export const documentStorageBucket = resolvedStorageBucket;
export const maxPdfUploadBytes = 20 * 1024 * 1024;

function sanitizeFileName(fileName: string) {
  return fileName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function getPdfTitleFromFileName(fileName: string) {
  const normalized = fileName.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim();

  if (!normalized) {
    return "Uploaded PDF";
  }

  return normalized
    .split(/\s+/)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(" ")
    .slice(0, 120);
}

export function buildDocumentStoragePath(userId: string, fileName: string) {
  const safeFileName = sanitizeFileName(fileName) || "source.pdf";

  return `${userId}/documents/${randomUUID()}-${safeFileName}`;
}

export function formatFileSize(bytes?: number | null) {
  if (!bytes || bytes < 1) {
    return "0 B";
  }

  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}

export function isPdfFile(file: File) {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

export function getStorageUploadErrorMessage(message?: string) {
  if (!message) {
    return "The PDF could not be uploaded right now.";
  }

  if (message.toLowerCase().includes("bucket")) {
    return `Supabase Storage bucket "${documentStorageBucket}" is not ready yet. Create it in Supabase Storage and try again.`;
  }

  return `The PDF upload failed: ${message}`;
}
