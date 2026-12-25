import "server-only";

import { after } from "next/server";
import type { Prisma } from "@prisma/client";
import {
  MAX_STUDENT_STORAGE_BYTES,
  STORAGE_FULL_MESSAGE,
} from "@/src/features/documents/domain/storage-space";
import { MAX_SOURCE_UPLOAD_BATCH } from "@/src/features/research/domain/limits";
import { prisma } from "@/src/lib/db/client";
import { toMessage } from "@/src/lib/errors";
import { createLogger } from "@/src/lib/logger";
import {
  buildDocumentStoragePath,
  documentStorageBucket,
  maxPdfUploadBytes,
} from "@/src/lib/storage/documents";
import {
  PDF_SIZE_MESSAGE,
  PDF_TYPE_MESSAGE,
  TOO_MANY_PENDING_MESSAGE,
  TOO_MANY_UPLOADS_MESSAGE,
  UPLOADS_UNAVAILABLE_MESSAGE,
} from "@/src/lib/storage/pdf-rules";
import { createSupabaseAdminClient } from "@/src/lib/supabase/admin";
import { requireOnboardedAppUser, requireUser } from "@/src/server/auth/session";
import { checkRateLimit, rateLimits } from "@/src/server/guards/rate-limit";

// The pass that lets a browser send one PDF straight to storage. Its row holds
// the owner and the path; the browser gets an id and a one-time address.
//
// Never log the address: whoever holds it can upload with it.

const log = createLogger("documents.pending-uploads");

/**
 * How old a pass must be before the sweep may take it. The address itself
 * stops working after 2 hours.
 */
export const PENDING_UPLOAD_LIFETIME_MS = 3 * 60 * 60_000;

/** How long a pass can be finished. Shorter, so that a finish and the sweep never meet. */
const FINISH_WINDOW_MS = PENDING_UPLOAD_LIFETIME_MS - 15 * 60_000;

const MAX_FILE_NAME_LENGTH = 255;
const SWEEP_INTERVAL_MS = 10 * 60_000;
const SWEEP_BATCH_SIZE = 500;
const PLACEHOLDERS_AT_ONCE = 10;

/**
 * What takes a file's place when its address may still work. An address accepts
 * a new file once its path is empty, but never while something is there.
 */
const PLACEHOLDER = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");

export type AdminClient = NonNullable<ReturnType<typeof createSupabaseAdminClient>>;
type Pass = { id: string; storagePath: string };

/** Leave `finishing` out: the upload being finished is counted by its real size. */
async function readStorageUse(db: Prisma.TransactionClient, userId: string, finishing?: string) {
  const since = new Date(Date.now() - PENDING_UPLOAD_LIFETIME_MS);
  // Passes first: a file saved between the two reads is then counted twice,
  // never missed.
  //
  // Passes the sweep may already take are left out, so old ones it hasn't
  // reached yet can't block a new upload.
  const pending = await db.pendingUpload.aggregate({
    where: {
      userId,
      settledAt: null,
      ...(finishing ? { id: { not: finishing } } : {}),
      OR: [{ createdAt: { gte: since } }, { claimedAt: { gte: since } }],
    },
    _sum: { declaredSize: true },
    _count: true,
  });
  // Some documents are text only and have no file.
  const saved = await db.document.aggregate({
    where: { userId, storagePath: { not: null } },
    _sum: { fileSizeBytes: true },
  });

  return {
    saved: saved._sum.fileSizeBytes ?? 0,
    pending: pending._sum.declaredSize ?? 0,
    pendingCount: pending._count,
  };
}

const hasRoom = (used: { saved: number; pending: number }, bytes: number) =>
  used.saved + used.pending + bytes <= MAX_STUDENT_STORAGE_BYTES;

/** One request per student at a time, so two can't both take the last space. */
export async function lockStudent(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
}

/** Whether the student has room for this many bytes more. */
export async function hasSpaceFor(
  db: Prisma.TransactionClient,
  userId: string,
  bytes: number,
  finishing?: string,
) {
  return hasRoom(await readStorageUse(db, userId, finishing), bytes);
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
  // The database refuses a NUL, and no real file name has a control character.
  if (typeof name !== "string" || !/\.pdf$/i.test(name) || /\p{Cc}/u.test(name)) return PDF_TYPE_MESSAGE;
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
    await lockStudent(tx, data.userId);
    const used = await readStorageUse(tx, data.userId);

    if (used.pendingCount >= MAX_SOURCE_UPLOAD_BATCH) {
      return { message: TOO_MANY_PENDING_MESSAGE };
    }
    if (!hasRoom(used, data.declaredSize)) {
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
    return { message: TOO_MANY_UPLOADS_MESSAGE };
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
  const storagePath = buildDocumentStoragePath(authUser.id);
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
    log.error(`could not start an upload: ${toMessage(error)}`);

    // Nobody was given the address, so the pass can go at once, unless a
    // deletion took it meanwhile: then it keeps track of a placeholder.
    if (uploadId) {
      await prisma.pendingUpload.deleteMany({ where: { id: uploadId, claimedAt: null } }).catch((cause) => {
        log.warn(`could not remove an unused pass: ${toMessage(cause)}`);
      });
    }

    return { message: UPLOADS_UNAVAILABLE_MESSAGE };
  }
}

/**
 * Take the pass, so that only one request can finish it. Null for a pass that
 * is unknown, someone else's, already taken, or too old.
 */
export async function claimPass(userId: string, uploadId: string) {
  const [pass] = await prisma.pendingUpload.updateManyAndReturn({
    where: {
      id: uploadId,
      userId,
      claimedAt: null,
      settledAt: null,
      createdAt: { gt: new Date(Date.now() - FINISH_WINDOW_MS) },
    },
    data: { claimedAt: new Date() },
    select: { id: true, storagePath: true, fileName: true, claimedAt: true },
  });
  return pass ?? null;
}

async function placePlaceholder(admin: AdminClient, storagePath: string) {
  const failure = await admin.storage
    .from(documentStorageBucket)
    .upload(storagePath, PLACEHOLDER, { contentType: "application/pdf", upsert: true })
    .then(({ error }) => error, (error: unknown) => error);

  if (failure) {
    log.warn(`could not replace an upload that is not kept: ${toMessage(failure)}`);
  }
  return !failure;
}

/**
 * Close the addresses of files that aren't kept: put a placeholder at each
 * path, and only then settle its pass. A pass whose placeholder fails stays
 * unsettled, so it still counts and the sweep cleans it up. Returns those.
 */
async function closePasses(admin: AdminClient, passes: readonly Pass[]): Promise<Pass[]> {
  const placed: boolean[] = [];

  for (let start = 0; start < passes.length; start += PLACEHOLDERS_AT_ONCE) {
    const few = passes.slice(start, start + PLACEHOLDERS_AT_ONCE);
    placed.push(...(await Promise.all(few.map((pass) => placePlaceholder(admin, pass.storagePath)))));
  }
  const closed = passes.filter((_, index) => placed[index]);

  if (closed.length > 0) {
    await prisma.pendingUpload
      .updateMany({ where: { id: { in: closed.map((pass) => pass.id) } }, data: { settledAt: new Date() } })
      .catch((error) => log.warn(`could not settle ${closed.length} upload(s): ${toMessage(error)}`));
  }
  return passes.filter((_, index) => !placed[index]);
}

/**
 * Close uploads that won't be finished. Takes each one the way a finish does, so
 * only one of the two can win: an upload being finished, or finished, is left
 * alone. Ids that are unknown or someone else's are ignored. Never throws.
 */
export async function closeUploads(userId: string, uploadIds: readonly string[]) {
  const ids = uploadIds.slice(0, MAX_SOURCE_UPLOAD_BATCH);
  const admin = createSupabaseAdminClient();

  if (!admin) {
    log.error("can't close uploads: no Supabase service role key is set");
    return;
  }

  try {
    const passes = await prisma.pendingUpload.updateManyAndReturn({
      where: { id: { in: ids }, userId, claimedAt: null, settledAt: null },
      data: { claimedAt: new Date() },
      select: { id: true, storagePath: true },
    });
    await closePasses(admin, passes);
  } catch (error) {
    log.warn(`could not close uploads: ${toMessage(error)}`);
  }
}

/** For a claimed upload whose file stays until the sweep: count what it really takes. Never throws. */
export async function recordRealSize(passId: string, bytes: number) {
  await prisma.pendingUpload
    .updateMany({ where: { id: passId, settledAt: null }, data: { declaredSize: bytes } })
    .catch((error) => log.warn(`could not record an upload's real size: ${toMessage(error)}`));
}

/** Close the address of a claimed upload that isn't kept. Never throws. */
export async function closeRefusedPass(admin: AdminClient, pass: Pass, realSize: number) {
  const failed = await closePasses(admin, [pass]);

  if (failed.length > 0) {
    await recordRealSize(pass.id, realSize);
  }
}

/**
 * For files whose documents were just deleted: close the address of each one
 * whose pass is still in the table. Returns every path that had a pass, for the
 * caller to leave alone, and how many of those files are still there.
 */
export async function closeDeletedPasses(
  storagePaths: string[],
): Promise<{ paths: Set<string>; failed: number }> {
  const find = () =>
    prisma.pendingUpload.findMany({
      where: { storagePath: { in: storagePaths } },
      select: { id: true, storagePath: true },
    });
  // Tried twice: without an answer no file can be removed, and nothing comes
  // back later for one that has no pass.
  const passes = await find().catch(find);
  const paths = new Set(passes.map((pass) => pass.storagePath));

  if (passes.length === 0) {
    return { paths, failed: 0 };
  }

  // Settled when the document was saved. Undone first, so that a failure from
  // here on leaves the file counted, at the real size recorded back then.
  try {
    await prisma.pendingUpload.updateMany({
      where: { id: { in: passes.map((pass) => pass.id) } },
      data: { settledAt: null },
    });
  } catch (error) {
    // The files stay, which keeps the addresses closed until the sweep.
    log.warn(`could not reopen ${passes.length} upload(s): ${toMessage(error)}`);
    return { paths, failed: passes.length };
  }

  return { paths, failed: await closeTakenPasses(passes) };
}

/**
 * Take every pass of a student whose address could still find its path empty
 * once their documents are deleted. For the transaction that deletes them, after
 * `lockStudent`. Close the passes once it is committed: if that never happens,
 * the sweep removes their files.
 *
 * A settled pass whose path no document uses has its placeholder already.
 */
export async function takeOverPasses(
  tx: Prisma.TransactionClient,
  userId: string,
  documentPaths: string[],
): Promise<Pass[]> {
  return tx.pendingUpload.updateManyAndReturn({
    where: { userId, OR: [{ settledAt: null }, { storagePath: { in: documentPaths } }] },
    data: { claimedAt: new Date(), settledAt: null },
    select: { id: true, storagePath: true },
  });
}

/** Close passes that a deletion took. Returns how many files are still there. Never throws. */
export async function closeTakenPasses(passes: readonly Pass[]): Promise<number> {
  if (passes.length === 0) {
    return 0;
  }
  const admin = createSupabaseAdminClient();

  if (!admin) {
    log.error("can't close upload addresses: no Supabase service role key is set");
    return passes.length;
  }

  return (await closePasses(admin, passes)).length;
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
    const isOld = {
      createdAt: { lt: cutoff },
      OR: [{ claimedAt: null }, { claimedAt: { lt: cutoff } }],
    };
    const old = await prisma.pendingUpload.findMany({
      where: isOld,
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
        log.warn(`could not remove ${unused.length} old upload(s): ${toMessage(failure)}`);
        done = old.filter((row) => inUse.has(row.storagePath));
      }
    }

    // Asked again: a close or a deletion may have taken one meanwhile, and its
    // new placeholder needs the record.
    const removed = await prisma.pendingUpload.deleteMany({
      where: { id: { in: done.map((row) => row.id) }, ...isOld },
    });
    return removed.count;
  } catch (error) {
    log.warn(`old upload cleanup failed: ${toMessage(error)}`);
    return 0;
  }
}

let nextSweepAt = 0;

/**
 * There is no scheduler in this app, so the sweep rides along with uploads. It
 * runs after the answer, which keeps a serverless host awake until it is done.
 */
function maybeSweepPendingUploads() {
  const now = Date.now();

  if (now < nextSweepAt) {
    return;
  }

  try {
    after(() => sweepPendingUploads());
    nextSweepAt = now + SWEEP_INTERVAL_MS;
  } catch {
    // `after` throws where there is no request, as in a script. The next upload sweeps.
  }
}
