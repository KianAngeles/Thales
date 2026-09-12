import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { env } from "@/src/lib/config/env";

// Kept whole rather than split into infra and document helpers. Both consumers
// — the upload action and the document detail page — are server code, so the
// client-safety argument for splitting does not apply, and two modules with two
// callers between them would be filing for its own sake.

export const documentStorageBucket = env.supabaseStorageBucket;
export const maxPdfUploadBytes = 20 * 1024 * 1024;
const pdfHeaderSearchBytes = 1024;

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

/**
 * Identity of an uploaded file, used to recognise a PDF the user already
 * has. Byte-identical only: a re-exported PDF is a genuinely different
 * file and gets its own document.
 */
export function computeFileHash(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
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

/**
 * ISO 32000 permits a short binary preamble, but the PDF header must begin
 * within the first 1,024 bytes. MIME type and extension remain useful form
 * hints; this signature is the first content-level gate.
 */
export function hasPdfSignature(bytes: Uint8Array) {
  const signature = [0x25, 0x50, 0x44, 0x46, 0x2d];
  const searchLength = Math.min(bytes.length, pdfHeaderSearchBytes);

  for (let offset = 0; offset <= searchLength - signature.length; offset += 1) {
    if (signature.every((byte, index) => bytes[offset + index] === byte)) {
      return true;
    }
  }

  return false;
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
