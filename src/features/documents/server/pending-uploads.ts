import "server-only";

import type { Prisma } from "@prisma/client";
import {
  MAX_STUDENT_STORAGE_BYTES,
  STORAGE_FULL_MESSAGE,
} from "@/src/features/documents/domain/storage-space";
import { MAX_SOURCE_UPLOAD_BATCH } from "@/src/features/research/domain/limits";
import { prisma } from "@/src/lib/db/client";
import { createLogger } from "@/src/lib/logger";
import {
  buildDocumentStoragePath,
  documentStorageBucket,
  maxPdfUploadBytes,
} from "@/src/lib/storage/documents";
import { PDF_SIZE_MESSAGE, PDF_TYPE_MESSAGE } from "@/src/lib/storage/pdf-rules";
import { createSupabaseAdminClient } from "@/src/lib/supabase/admin";
import { requireOnboardedAppUser, requireUser } from "@/src/server/auth/session";
import { checkRateLimit, rateLimits } from "@/src/server/guards/rate-limit";

// The pass that lets a browser send one PDF straight to storage. Its row holds
// the owner and the path; the browser gets an id and a one-time address.
//
// Never log the address: whoever holds it can upload with it.

const log = createLogger("documents.pending-uploads");

/**
 * How long a pass can be finished, and how old it must be before the sweep may
 * take it. One number for both, so the two can never meet. The address itself
 * stops working after 2 hours.
 */
export const PENDING_UPLOAD_LIFETIME_MS = 3 * 60 * 60_000;

export const UPLOADS_UNAVAILABLE_MESSAGE =
  "Uploads aren't available right now. Please try again later.";
const TOO_MANY_UPLOADS_MESSAGE =
  "You have too many uploads in progress. Wait for one to finish, then try again.";

const MAX_FILE_NAME_LENGTH = 255;
const SWEEP_INTERVAL_MS = 10 * 60_000;
const SWEEP_BATCH_SIZE = 500;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function readStorageUse(db: Prisma.TransactionClient, userId: string) {
  const since = new Date(Date.now() - PENDING_UPLOAD_LIFETIME_MS);
  // Some documents are text only and have no file.
  const saved = await db.document.aggregate({
    where: { userId, storagePath: { not: null } },
    _sum: { fileSizeBytes: true },
  });
  // Passes the sweep may already take are left out, so old ones it hasn't
  // reached yet can't block a new upload.
  const pending = await db.pendingUpload.aggregate({
    where: {
      userId,
      settledAt: null,
      OR: [{ createdAt: { gte: since } }, { claimedAt: { gte: since } }],
    },
    _sum: { declaredSize: true },
    _count: true,
  });

  return {
    saved: saved._sum.fileSizeBytes ?? 0,
    pending: pending._sum.declaredSize ?? 0,
    pendingCount: pending._count,
  };
}

/** Bytes in the student's saved PDFs, and in their uploads in progress. */
export async function usedStorageBytes(
  userId: string,
): Promise<{ saved: number; pending: number }> {
  const { saved, pending } = await readStorageUse(prisma, userId);
  return { saved, pending };
}

/** What is wrong with the file the browser describes, or null. */
function describedFileProblem(name: unknown, size: unknown): string | null {
  if (typeof name !== "string" || !/\.pdf$/i.test(name)) return PDF_TYPE_MESSAGE;
  if (name.length > MAX_FILE_NAME_LENGTH) {
    return `Keep the file name to ${MAX_FILE_NAME_LENGTH} characters or fewer.`;
  }
  if (!Number.isInteger(size) || (size as number) < 1) return "Choose a PDF file to upload.";
  if ((size as number) > maxPdfUploadBytes) return PDF_SIZE_MESSAGE;
  return null;
}

/** Check the student's space and write the pass, as one step. */
async function reservePass(data: {
  userId: string;
  storagePath: string;
  fileName: string;
  declaredSize: number;
}): Promise<{ id: string } | { message: string }> {
  return prisma.$transaction(async (tx) => {
    // One request per student at a time, so two can't both take the last space.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${data.userId} FOR UPDATE`;
    const used = await readStorageUse(tx, data.userId);

    if (used.pendingCount >= MAX_SOURCE_UPLOAD_BATCH) {
      return { message: TOO_MANY_UPLOADS_MESSAGE };
    }
    if (used.saved + used.pending + data.declaredSize > MAX_STUDENT_STORAGE_BYTES) {
      return { message: STORAGE_FULL_MESSAGE };
    }

    return tx.pendingUpload.create({ data, select: { id: true } });
  });
}

/** `input` comes from the browser, so nothing about it is taken for granted. */
export async function startPdfUpload(
  input: { name?: unknown; size?: unknown } | null | undefined,
): Promise<{ uploadId: string; url: string } | { message: string }> {
  const appUser = await requireOnboardedAppUser();
  const limit = await checkRateLimit(rateLimits.upload, appUser.id);

  if (!limit.ok) {
    return { message: "Too many uploads at once. Wait a few minutes and try again." };
  }

  const authUser = await requireUser();
  const name = input?.name;
  const size = input?.size;
  const problem = describedFileProblem(name, size);

  if (problem) {
    return { message: problem };
  }

  const admin = createSupabaseAdminClient();

  if (!admin) {
    log.error("can't start an upload: no Supabase service role key is set");
    return { message: UPLOADS_UNAVAILABLE_MESSAGE };
  }

  maybeSweepPendingUploads();

  const fileName = name as string;
  const storagePath = buildDocumentStoragePath(authUser.id, fileName);
  let uploadId: string | null = null;

  try {
    const reserved = await reservePass({
      userId: appUser.id,
      storagePath,
      fileName,
      declaredSize: size as number,
    });

    if ("message" in reserved) {
      return reserved;
    }

    uploadId = reserved.id;
    const { data, error } = await admin.storage
      .from(documentStorageBucket)
      .createSignedUploadUrl(storagePath);

    if (error) {
      throw error;
    }

    return { uploadId, url: data.signedUrl };
  } catch (error) {
    log.error(`could not start an upload: ${messageOf(error)}`);

    // Nobody was given the address, so the pass can go at once.
    if (uploadId) {
      await prisma.pendingUpload.deleteMany({ where: { id: uploadId } }).catch((cause) => {
        log.warn(`could not remove an unused pass: ${messageOf(cause)}`);
      });
    }

    return { message: UPLOADS_UNAVAILABLE_MESSAGE };
  }
}

/**
 * Remove old passes and the files they left behind, one batch per call. A file
 * that a saved document uses is kept. If storage fails, the rows stay for the
 * next sweep. Returns how many passes were removed.
 */
export async function sweepPendingUploads(
  olderThanMs = PENDING_UPLOAD_LIFETIME_MS,
): Promise<number> {
  try {
    const admin = createSupabaseAdminClient();

    if (!admin) {
      log.warn("can't sweep old uploads: no Supabase service role key is set");
      return 0;
    }

    const cutoff = new Date(Date.now() - olderThanMs);
    const old = await prisma.pendingUpload.findMany({
      where: {
        createdAt: { lt: cutoff },
        OR: [{ claimedAt: null }, { claimedAt: { lt: cutoff } }],
      },
      orderBy: { createdAt: "asc" },
      take: SWEEP_BATCH_SIZE,
      select: { id: true, storagePath: true },
    });

    if (old.length === 0) {
      return 0;
    }

    const documents = await prisma.document.findMany({
      where: { storagePath: { in: old.map((row) => row.storagePath) } },
      select: { storagePath: true },
    });
    const inUse = new Set(documents.map((document) => document.storagePath));
    const unused = old.filter((row) => !inUse.has(row.storagePath));
    let done = old;

    if (unused.length > 0) {
      const failure = await admin.storage
        .from(documentStorageBucket)
        .remove(unused.map((row) => row.storagePath))
        .then(({ error }) => error, (error: unknown) => error);

      if (failure) {
        log.warn(`could not remove ${unused.length} old upload(s): ${messageOf(failure)}`);
        done = old.filter((row) => inUse.has(row.storagePath));
      }
    }

    const removed = await prisma.pendingUpload.deleteMany({
      where: { id: { in: done.map((row) => row.id) } },
    });
    return removed.count;
  } catch (error) {
    log.warn(`old upload cleanup failed: ${messageOf(error)}`);
    return 0;
  }
}

let nextSweepAt = 0;
let sweepInFlight = false;

/** There is no scheduler in this app, so the sweep rides along with uploads. */
function maybeSweepPendingUploads() {
  const now = Date.now();

  if (sweepInFlight || now < nextSweepAt) {
    return;
  }

  nextSweepAt = now + SWEEP_INTERVAL_MS;
  sweepInFlight = true;
  void sweepPendingUploads().finally(() => {
    sweepInFlight = false;
  });
}
