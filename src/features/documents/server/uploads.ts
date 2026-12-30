import "server-only";

import { after } from "next/server";
import { STORAGE_FULL_MESSAGE } from "@/src/features/documents/domain/storage-space";
import {
  PDF_SIZE_MESSAGE,
  TOO_MANY_UPLOADS_MESSAGE,
  UPLOAD_INTERRUPTED_MESSAGE,
  UPLOADS_UNAVAILABLE_MESSAGE,
} from "@/src/lib/storage/pdf-rules";
import {
  DocumentIngestionStatus,
  DocumentOrigin,
  DocumentSourceType,
  Prisma,
} from "@prisma/client";
import {
  requireOnboardedAppUser,
  requireUser,
} from "@/src/server/auth/session";
import { resolveOwnedCollectionId } from "@/src/features/documents/server/collections";
import {
  claimPass,
  closeRefusedPass,
  closeUploads,
  hasSpaceFor,
  lockStudent,
  recordRealSize,
  type AdminClient,
} from "@/src/features/documents/server/pending-uploads";
import { prisma } from "@/src/lib/db/client";
import { toMessage } from "@/src/lib/errors";
import { createLogger } from "@/src/lib/logger";
import { createSupabaseAdminClient } from "@/src/lib/supabase/admin";
import { countPdfPages, extractPdfMarkdown } from "@/src/lib/pdf/extraction";
import { toPageCount } from "@/src/lib/pdf/page-count";
import {
  buildDocumentStoragePath,
  computeFileHash,
  documentStorageBucket,
  getPdfTitleFromFileName,
  getStorageUploadErrorMessage,
  hasPdfSignature,
  maxPdfUploadBytes,
} from "@/src/lib/storage/documents";
import { revalidateDocumentRoutes } from "@/src/features/documents/actions/revalidate";
import { checkRateLimit, rateLimits } from "@/src/server/guards/rate-limit";

// The one PDF upload path: validation, hashing, dedupe, extraction, the
// student's space, and the Document row. A file arrives in one of two ways: the
// browser put it in storage with a pass (`pending-uploads.ts`), or the server
// already holds its bytes, as it does for an open-access paper.
//
// It lives here rather than in `actions/uploads.ts`, where it was written,
// because the Research workspace adds a third caller. Everything exported from
// a `"use server"` module is a public endpoint reachable by direct POST, so
// leaving this there and exporting it would have turned an internal helper
// into one — for the sake of an import. The thin actions stay in
// `actions/uploads.ts`; this is what they and `research/server/sources.ts`
// share, and there is no second upload pipeline anywhere.

const log = createLogger("documents.uploads");

export type PdfUploadFieldErrors = {
  title?: string;
  file?: string;
};

export type PdfUploadResult =
  | { status: "invalid"; fieldErrors: PdfUploadFieldErrors }
  | { status: "error"; message: string }
  | {
      status: "success";
      documentId: string;
      documentTitle: string;
      /** The file was already in the library, so nothing new was stored. */
      reused: boolean;
      /** The PDF's own Title, read only from a file extracted by this upload. */
      embeddedTitle?: string | null;
    };

/**
 * Re-uploading a file the user already has should reuse that document
 * rather than create a second copy — the same PDF re-attached in chat is
 * the same study material, along with any summary or cards already made
 * from it. A hidden copy (chat attachment or research source) is promoted
 * to a library document if the user later uploads it deliberately.
 */
async function findReusableDocument(input: {
  userId: string;
  contentHash: string;
  origin: DocumentOrigin;
  collectionId: string | null;
}) {
  const existing = await prisma.document.findUnique({
    where: {
      userId_contentHash: {
        userId: input.userId,
        contentHash: input.contentHash,
      },
    },
    select: {
      id: true,
      title: true,
      origin: true,
      collectionId: true,
      pageCount: true,
    },
  });

  if (!existing) {
    return null;
  }

  // Any hidden copy (a chat attachment or a research source PDF) joins the
  // Library when the user uploads it there, so it shows and is never treated
  // as removable when the chat or project that brought it in is deleted.
  if (
    input.origin === DocumentOrigin.LIBRARY &&
    existing.origin !== DocumentOrigin.LIBRARY
  ) {
    await prisma.document.update({
      where: { id: existing.id },
      data: { origin: DocumentOrigin.LIBRARY },
    });
  }

  // Filling in a missing collection is a helpful default; moving a document
  // that's already organized somewhere would be surprising, so that's left
  // alone.
  if (!existing.collectionId && input.collectionId) {
    await prisma.document.update({
      where: { id: existing.id },
      data: { collectionId: input.collectionId },
    });
  }

  return existing;
}

/**
 * Counts the pages of a document saved before they were counted. Raw SQL, so
 * `updatedAt` stays: a price is no reason to move it to the top of the Library.
 */
async function fillPageCount(documentId: string, bytes: Uint8Array) {
  const pageCount = await countPdfPages(bytes);

  if (pageCount === null) {
    return;
  }

  await prisma.$executeRaw`
    UPDATE "Document" SET "pageCount" = ${pageCount}
    WHERE "id" = ${documentId} AND "pageCount" IS NULL`
    .catch((error: unknown) => {
      // The document is the student's either way; its price stays a guess.
      log.warn(`could not save a page count: ${toMessage(error)}`);
    });
}

type PdfDetails = {
  title?: string;
  origin?: DocumentOrigin;
  collectionId?: string | null;
};

const NOT_SAVED_MESSAGE =
  "The PDF upload succeeded, but the document record could not be created. The file was rolled back.";

const failed = (message: string): PdfUploadResult => ({ status: "error", message });
const invalid = (fieldErrors: PdfUploadFieldErrors): PdfUploadResult => ({
  status: "invalid",
  fieldErrors,
});

/** A deletion took the pass while its upload was being finished. The deletion closes the address. */
class PassTakenOver extends Error {}

function adminClient() {
  const admin = createSupabaseAdminClient();

  if (!admin) {
    log.error("can't save a PDF: no Supabase service role key is set");
  }
  return admin;
}

/** Save a PDF whose bytes the server already holds: an open-access paper. */
export async function storePdfBytes(
  input: PdfDetails & { bytes: Uint8Array; fileName: string },
): Promise<PdfUploadResult> {
  const appUser = await requireOnboardedAppUser();
  const limit = await checkRateLimit(rateLimits.upload, appUser.id);

  if (!limit.ok) {
    return failed(TOO_MANY_UPLOADS_MESSAGE);
  }

  const authUser = await requireUser();
  const admin = adminClient();

  if (!admin) {
    return failed(UPLOADS_UNAVAILABLE_MESSAGE);
  }

  return savePdf(admin, appUser.id, {
    ...input,
    storagePath: buildDocumentStoragePath(authUser.id),
  });
}

/**
 * Save a PDF the browser put in storage. The path and the owner come from the
 * pass, never from the browser. Not rate limited: starting already was, and
 * each finish needs a pass of its own.
 */
export async function finishPdfUpload(
  input: PdfDetails & { uploadId: string },
): Promise<PdfUploadResult> {
  const appUser = await requireOnboardedAppUser();
  const { uploadId, ...details } = input;

  if (!uploadId) {
    return invalid({ file: "Choose a PDF file to upload." });
  }

  const admin = adminClient();

  if (!admin) {
    return failed(UPLOADS_UNAVAILABLE_MESSAGE);
  }

  let pass: Awaited<ReturnType<typeof claimPass>>;

  try {
    pass = await claimPass(appUser.id, uploadId);
  } catch (error) {
    log.error(`could not take an upload: ${toMessage(error)}`);
    after(() => closeUploads(appUser.id, [uploadId]));
    return failed(UPLOAD_INTERRUPTED_MESSAGE);
  }

  if (!pass) {
    return failed(UPLOAD_INTERRUPTED_MESSAGE);
  }

  let bytes: Uint8Array;

  try {
    const { data, error } = await admin.storage.from(documentStorageBucket).download(pass.storagePath);

    if (error) {
      throw error;
    }
    bytes = new Uint8Array(await data.arrayBuffer());
  } catch (error) {
    // The pass stays claimed, and the sweep removes whatever is there.
    log.warn(`could not read an uploaded PDF: ${toMessage(error)}`);
    return failed(UPLOAD_INTERRUPTED_MESSAGE);
  }

  // Read now, because the parser empties the bytes it is given.
  const size = bytes.length;

  try {
    return await savePdf(admin, appUser.id, {
      ...details,
      bytes,
      fileName: pass.fileName,
      storagePath: pass.storagePath,
      pass,
    });
  } catch (error) {
    // Sign-in came before the claim, so no redirect ends up here. The pass
    // stays claimed, and the sweep removes the file.
    log.error(`could not finish an upload: ${toMessage(error)}`);
    await recordRealSize(pass.id, size);
    return failed(UPLOAD_INTERRUPTED_MESSAGE);
  }
}

/**
 * Check a PDF and save it as a document. With a `pass` the file is already at
 * `storagePath`; without one, it is put there once it has passed every check.
 */
async function savePdf(
  admin: AdminClient,
  userId: string,
  input: PdfDetails & {
    bytes: Uint8Array;
    fileName: string;
    storagePath: string;
    pass?: { id: string; claimedAt: Date | null };
  },
): Promise<PdfUploadResult> {
  const { bytes, fileName, storagePath, pass, origin = DocumentOrigin.LIBRARY } = input;
  const passId = pass?.id;
  const size = bytes.length;
  const title = (input.title ?? "").trim();
  const collectionId = await resolveOwnedCollectionId(userId, input.collectionId ?? null);
  let stored = Boolean(passId);

  /** The file isn't kept. An address that still works must not find its path empty. */
  async function discard() {
    if (passId) {
      await closeRefusedPass(admin, { id: passId, storagePath }, size);
    } else if (stored) {
      const failure = await admin.storage
        .from(documentStorageBucket)
        .remove([storagePath])
        .then(({ error }) => error, (error: unknown) => error);

      if (failure) {
        log.warn(`could not remove a PDF that was not saved, so an untracked file may remain: ${toMessage(failure)}`);
      }
    }
  }
  async function refuse(result: PdfUploadResult) {
    await discard();
    return result;
  }
  const succeed = (
    document: { id: string; title: string },
    more: { reused: boolean; embeddedTitle?: string | null },
  ): PdfUploadResult => {
    revalidateDocumentRoutes(document.id);
    return { status: "success", documentId: document.id, documentTitle: document.title, ...more };
  };

  if (title.length > 120) {
    return refuse(invalid({ title: "Keep the title under 120 characters." }));
  }
  if (size > maxPdfUploadBytes) {
    return refuse(invalid({ file: PDF_SIZE_MESSAGE }));
  }
  if (!hasPdfSignature(bytes)) {
    return refuse(invalid({ file: "This file is not a valid PDF." }));
  }

  const contentHash = computeFileHash(bytes);
  const findReusable = () => findReusableDocument({ userId, contentHash, origin, collectionId });

  // Checked before the space, because a file the student already has takes none.
  const reusable = await findReusable();

  if (reusable) {
    await discard();

    if (reusable.pageCount === null) {
      await fillPageCount(reusable.id, bytes);
    }

    return succeed(reusable, { reused: true });
  }

  // Checked again when the document is saved. This one saves a pointless upload.
  if (!passId && !(await hasSpaceFor(prisma, userId, size))) {
    return failed(STORAGE_FULL_MESSAGE);
  }

  // The parser empties the bytes it is given, so it gets a copy when they are
  // still to be uploaded.
  const extraction = await extractPdfMarkdown(passId ? bytes : bytes.slice());

  if (extraction.status === "FAILED") {
    return refuse(
      invalid({
        file:
          extraction.failureReason === "invalid"
            ? "This PDF is malformed or could not be read."
            : "This PDF is too complex to process safely. Try a shorter or simplified copy.",
      }),
    );
  }

  if (!passId) {
    const failure = await admin.storage
      .from(documentStorageBucket)
      .upload(storagePath, bytes, {
        cacheControl: "3600",
        contentType: "application/pdf",
        upsert: false,
      })
      .then(({ error }) => error, (error: unknown) => error);

    // Even a failed upload may have left the file there.
    stored = true;
    if (failure) {
      return refuse(failed(getStorageUploadErrorMessage(toMessage(failure))));
    }
  }

  const embeddedTitle = extraction.embeddedTitle ?? null;

  /** A save that timed out may still have gone through, so look before removing anything. */
  async function recover(cause: unknown): Promise<PdfUploadResult> {
    log.error(`could not save an uploaded PDF: ${toMessage(cause)}`);
    let document: { id: string; title: string } | null;

    try {
      document = await prisma.$transaction(async (tx) => {
        // Waits for a save that is still under way.
        await lockStudent(tx, userId);
        return tx.document.findFirst({ where: { userId, storagePath }, select: { id: true, title: true } });
      });
    } catch (error) {
      log.warn(
        `could not check whether a PDF was saved, so ${passId ? "its file is left" : "an untracked file may remain"}: ${toMessage(error)}`,
      );
      if (passId) {
        await recordRealSize(passId, size);
      }
      return failed(UPLOAD_INTERRUPTED_MESSAGE);
    }

    return document
      ? succeed(document, { reused: false, embeddedTitle })
      : refuse(failed(NOT_SAVED_MESSAGE));
  }

  let refusal = STORAGE_FULL_MESSAGE;

  try {
    const document = await prisma.$transaction(async (tx) => {
      await lockStudent(tx, userId);

      if (!(await hasSpaceFor(tx, userId, size, passId))) {
        return null;
      }

      if (pass) {
        // Only while this finish still has the pass: deleting the study data or
        // the account takes it over. The real size is what counts if deleting
        // the document reopens the pass.
        const { count } = await tx.pendingUpload.updateMany({
          where: { id: pass.id, claimedAt: pass.claimedAt, settledAt: null },
          data: { settledAt: new Date(), declaredSize: size },
        });

        if (count === 0) {
          throw new PassTakenOver();
        }
      }

      return tx.document.create({
        data: {
          title: title || getPdfTitleFromFileName(fileName),
          content: "",
          userId,
          collectionId,
          sourceType: DocumentSourceType.PDF,
          ingestionStatus: DocumentIngestionStatus.PENDING,
          origin,
          contentHash,
          extractedText: extraction.markdown || null,
          extractionStatus: extraction.status,
          extractionCharCount: extraction.charCount,
          extractedAt: new Date(),
          pageCount: toPageCount(extraction.pageCount),
          storageBucket: documentStorageBucket,
          storagePath,
          originalFileName: fileName,
          fileMimeType: "application/pdf",
          fileSizeBytes: size,
        },
        select: { id: true, title: true },
      });
    });

    if (document) {
      return succeed(document, { reused: false, embeddedTitle });
    }
  } catch (error) {
    if (error instanceof PassTakenOver) {
      const interrupted = failed(UPLOAD_INTERRUPTED_MESSAGE);
      // With no pass left, nobody else would close the address.
      const taken = await prisma.pendingUpload.count({ where: { id: passId } });
      return taken > 0 ? interrupted : refuse(interrupted);
    }
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
      return recover(error);
    }
    refusal = NOT_SAVED_MESSAGE;
  }

  // No space, or another upload of the same file was saved first. If the file is
  // in the Library by now, that document is the answer either way.
  await discard();
  const winner = await findReusable();
  return winner ? succeed(winner, { reused: true }) : failed(refusal);
}
