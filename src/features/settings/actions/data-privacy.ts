"use server";

import type { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import {
  closeTakenPasses,
  lockStudent,
  takeOverPasses,
} from "@/src/features/documents/server/pending-uploads";
import {
  removeFilesWithoutPass,
  type StoredFile,
} from "@/src/features/documents/server/remove-stored-files";
import { prisma } from "@/src/lib/db/client";
import {
  getOptionalUser,
  requireAppUser,
  requireOnboardedAppUser,
} from "@/src/server/auth/session";
import {
  CLEAR_CHATS_PHRASE,
  DELETE_ACCOUNT_PHRASE,
  DELETE_DATA_PHRASE,
  phraseMatches,
  type DestructiveResult,
} from "@/src/features/settings/domain/data-privacy";
import { createSupabaseAdminClient } from "@/src/lib/supabase/admin";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { createLogger } from "@/src/lib/logger";

// The three destructive rows in Data & privacy.
//
// Every one of them takes the phrase the dialog made the user type and checks
// it here as well. The dialog is the usability half — it makes the action
// deliberate — and this is the correctness half: a server action is a public
// endpoint, and "the client would not have called it" has never been an
// authorization check.

// A `"use server"` module may export only server functions, so the phrases,
// the result type, and the comparison live in `src/features/settings/domain/data-privacy.ts` and
// are imported back here.
const mistypedPhrase = "That confirmation did not match. Nothing was deleted.";
/** The address the terms give for problems. */
const contactAddress = "thales@kianangeles.dev";
const logger = createLogger("settings.data-privacy");

function accountDeletionPartialMessage(storageWarningCount: number) {
  const storageDetail = storageWarningCount
    ? ` ${storageWarningCount} uploaded ${
        storageWarningCount === 1 ? "file" : "files"
      } also could not be removed from storage.`
    : "";

  return `Your account data was deleted, but the sign-in itself could not be removed.${storageDetail} Contact support at ${contactAddress} to finish closing the account.`;
}

/** Double the default, as for deleting a project: a large library takes longer to cascade. */
const DELETION_LIMIT = { timeout: 10_000 };

/** What a deletion has to clear from storage once it is committed. */
type StoredFiles = { documents: StoredFile[]; passes: Awaited<ReturnType<typeof takeOverPasses>> };

/**
 * The first steps of the transaction that deletes a student's documents. The
 * lock comes first: a save, or a new upload, comes either before all of this or
 * after it. The paths are read before the delete, because after it there is no
 * row left to learn them from.
 */
async function claimStoredFiles(tx: Prisma.TransactionClient, userId: string): Promise<StoredFiles> {
  await lockStudent(tx, userId);
  const documents = await tx.document.findMany({
    where: { userId },
    select: { storageBucket: true, storagePath: true },
  });
  const passes = await takeOverPasses(
    tx,
    userId,
    documents.flatMap((document) => document.storagePath ?? []),
  );

  return { documents, passes };
}

/**
 * Clears a deletion's files, after its commit. An address that could still work
 * gets a placeholder; the other files are removed. Returns how many are still
 * there. Never throws: the rows are already gone, so a failure here must not
 * tell the student that their data is still there.
 */
async function clearStoredFiles({ documents, passes }: StoredFiles) {
  const withPass = new Set(passes.map((pass) => pass.storagePath));
  const left = await Promise.all([
    closeTakenPasses(passes),
    removeFilesWithoutPass(documents.filter((file) => !withPass.has(file.storagePath ?? ""))),
  ]);

  return left[0] + left[1];
}

/**
 * Deletes every Study Partner conversation, keeping documents and outputs.
 *
 * `ChatMessage` cascades from `ChatSession`, so one `deleteMany` is the whole
 * operation.
 */
export async function clearChatHistoryAction(
  confirmation: string,
): Promise<DestructiveResult> {
  const appUser = await requireOnboardedAppUser();

  if (!phraseMatches(confirmation, CLEAR_CHATS_PHRASE)) {
    return { message: mistypedPhrase };
  }

  let deleted: { count: number };

  try {
    deleted = await prisma.chatSession.deleteMany({
      where: { userId: appUser.id },
    });
  } catch {
    return {
      message: "Could not clear your chat history. Try again in a moment.",
    };
  }

  revalidatePath("/study-partner");
  revalidatePath("/home");
  revalidatePath("/settings");
  revalidatePath("/", "layout");

  return { ok: true, deletedCount: deleted.count };
}

/**
 * Deletes the library and everything generated from it, keeping the account.
 *
 * Research projects go too. They are study data by any reading, and the row’s
 * own copy now names them — a student who deletes their library and finds their
 * thesis gone would have been told, and one who wanted to keep it can archive
 * or export first.
 *
 * The explicit deletes are not redundant with the cascades below them: a
 * collection-backed quiz hangs off a `Collection` and no document at all, and
 * a progress event can carry a null `documentId`, so neither would be reached
 * by deleting documents alone. Documents go second to last and collections
 * last, so each cascade has already been narrowed by the sweep above it.
 *
 * Document-attached conversations go too, because `ChatSession.document`
 * cascades. That is correct rather than incidental — a conversation about a
 * document that no longer exists cannot be resumed — and the row's copy says
 * so rather than leaving it to be discovered.
 */
export async function deleteStudyDataAction(
  confirmation: string,
): Promise<DestructiveResult> {
  const appUser = await requireOnboardedAppUser();

  if (!phraseMatches(confirmation, DELETE_DATA_PHRASE)) {
    return { message: mistypedPhrase };
  }

  let deleted: StoredFiles & { projectCount: number };

  try {
    deleted = await prisma.$transaction(async (tx) => {
      const files = await claimStoredFiles(tx, appUser.id);
      const where = { userId: appUser.id };

      // First, and independent of everything below it in R0. From R2 a
      // project owns sources that point at documents with SetNull, so taking
      // the projects out before the documents avoids nulling columns on rows
      // that are about to be deleted anyway.
      const projects = await tx.researchProject.deleteMany({ where });
      await tx.progressEvent.deleteMany({ where });
      await tx.quizSet.deleteMany({ where });
      await tx.flashcardSet.deleteMany({ where });
      await tx.summary.deleteMany({ where });
      await tx.document.deleteMany({ where });
      await tx.collection.deleteMany({ where });

      return { ...files, projectCount: projects.count };
    }, DELETION_LIMIT);
  } catch {
    return {
      message:
        "Could not delete your study data. Nothing was removed — try again in a moment.",
    };
  }

  const storageWarningCount = await clearStoredFiles(deleted);

  revalidatePath("/library");
  revalidatePath("/home");
  revalidatePath("/flashcards");
  revalidatePath("/quizzes");
  revalidatePath("/study");
  revalidatePath("/research");
  revalidatePath("/study-partner");
  revalidatePath("/settings");
  revalidatePath("/", "layout");

  return {
    ok: true,
    deletedCount: deleted.documents.length,
    // Counted separately rather than folded into deletedCount: a project is
    // not a document, and the toast names the two apart.
    deletedProjectCount: deleted.projectCount,
    storageWarningCount,
  };
}

/**
 * Deletes the account: the study data, the Prisma user, and the Supabase login.
 * Works for a student who hasn't agreed to the terms, too.
 *
 * The order is deliberate, because the failure directions are not symmetric.
 *
 *   1. The database: `user.deleteMany`, which cascades every table — documents
 *      included — without treating a duplicate request as an error. Only upload
 *      passes stay, without their owner or file name, for the sweep. The
 *      student's invite goes with it, in any letter case.
 *   2. The Supabase auth user, which needs the service role key.
 *   3. Storage through the admin client, after no live document row can point
 *      at an object being removed.
 *
 * Doing 2 before 1 would leave a Prisma row nobody can ever sign in to reach.
 * Doing 3 before 1 can leave live document rows pointing at files that are
 * already gone. The service role key is checked before any external mutation,
 * and every failure after the database delete is reported as partial rather
 * than claiming nothing changed.
 */
export async function deleteAccountAction(
  confirmation: string,
): Promise<DestructiveResult> {
  const appUser = await requireAppUser();
  const authUser = await getOptionalUser();

  if (!phraseMatches(confirmation, DELETE_ACCOUNT_PHRASE)) {
    return { message: mistypedPhrase };
  }

  const admin = createSupabaseAdminClient();

  if (!admin || !authUser) {
    return {
      message:
        "Account deletion is not available in this environment. Your data has not been touched.",
    };
  }

  let files: StoredFiles;
  let prepared = false;

  try {
    files = await prisma.$transaction(async (tx) => {
      const claimed = await claimStoredFiles(tx, appUser.id);
      // The passes outlive the account, so the file's name goes from every one.
      await tx.pendingUpload.updateMany({ where: { userId: appUser.id }, data: { fileName: "" } });
      prepared = true;
      // Compared exactly: in Prisma's case-insensitive search, _ and % match other emails too.
      await tx.$executeRaw`DELETE FROM "InvitedEmail" WHERE lower("email") = ${appUser.email.trim().toLowerCase()}`;
      await tx.user.deleteMany({
        where: { id: appUser.id, authUserId: authUser.id },
      });

      return claimed;
    }, DELETION_LIMIT);
  } catch (error) {
    if (!prepared) {
      logger.error("Could not prepare account deletion", {
        appUserId: appUser.id,
        error,
      });

      return {
        message:
          "Could not prepare your account for deletion. Nothing was removed — try again in a moment.",
      };
    }

    logger.error("Database account deletion failed", {
      appUserId: appUser.id,
      authUserId: authUser.id,
      error,
    });

    return {
      message:
        "Could not delete your account. Nothing was removed — try again in a moment.",
    };
  }

  let authDeleteError: { status?: number; message?: string } | null = null;
  let authDeleteThrew = false;
  let authDeleteThrownError: unknown;

  try {
    ({ error: authDeleteError } = await admin.auth.admin.deleteUser(authUser.id));
  } catch (error) {
    authDeleteThrew = true;
    authDeleteThrownError = error;
  }

  // Remove the identity immediately after the database row. Waiting on
  // storage first would leave a window where another sign-in could recreate
  // the app user through auth synchronization. The service-role client stays
  // authorized for the best-effort orphan cleanup even after auth deletion.
  const storageWarningCount = await clearStoredFiles(files);

  if (authDeleteThrew) {
    logger.error("Auth user deletion threw after account data was removed", {
      authUserId: authUser.id,
      error: authDeleteThrownError,
      storageWarningCount,
    });

    return {
      storageWarningCount,
      message: accountDeletionPartialMessage(storageWarningCount),
    };
  }

  // A duplicate request can race the first one after the auth identity has
  // already gone. Supabase reports that as 404, which is the requested state.
  if (authDeleteError && authDeleteError.status !== 404) {
    // The data is already gone and only the login remains. Logged because
    // finishing it is an operator's job, and said plainly to the user because
    // "try again" would not describe what is actually left.
    logger.error("Auth user not removed after account data was deleted", {
      authUserId: authUser.id,
      status: authDeleteError.status,
      message: authDeleteError.message,
      storageWarningCount,
    });

    return {
      storageWarningCount,
      message: accountDeletionPartialMessage(storageWarningCount),
    };
  }

  try {
    const supabase = await createServerSupabaseClient();
    await supabase.auth.signOut();
  } catch (error) {
    // The auth identity is already gone. A stale local cookie cannot restore
    // it, so a best-effort sign-out failure must not turn completed deletion
    // into a false failure result.
    logger.warn("Local sign-out failed after account deletion", {
      authUserId: authUser.id,
      error,
    });
  }

  return { ok: true, storageWarningCount };
}
