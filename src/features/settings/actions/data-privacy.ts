"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/src/lib/db/client";
import {
  getOptionalUser,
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

/**
 * Removes every stored PDF belonging to a set of documents.
 *
 * Driven off the `storagePath` the rows already carry rather than by listing
 * the user's storage prefix. Those paths are what the app itself wrote, so this
 * deletes exactly what these documents own and nothing that merely shares a
 * prefix. Failures are counted, never thrown: the database rows are already
 * gone by this point, and refusing to report success over an orphaned object
 * would tell the user their data is still there when it is not.
 */
async function removeStoredFiles(
  files: Array<{ storageBucket: string | null; storagePath: string | null }>,
) {
  const removable = files.filter(
    (file): file is { storageBucket: string; storagePath: string } =>
      Boolean(file.storageBucket && file.storagePath),
  );

  if (removable.length === 0) {
    return 0;
  }

  const supabase = await createServerSupabaseClient();
  const byBucket = new Map<string, string[]>();

  for (const file of removable) {
    byBucket.set(file.storageBucket, [
      ...(byBucket.get(file.storageBucket) ?? []),
      file.storagePath,
    ]);
  }

  let warnings = 0;

  for (const [bucket, paths] of byBucket) {
    // One call per bucket rather than one per file. `remove` takes a list, and
    // a library of two hundred PDFs is two hundred round trips otherwise.
    const { error } = await supabase.storage.from(bucket).remove(paths);

    if (error) {
      warnings += paths.length;
    }
  }

  return warnings;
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
  revalidatePath("/dashboard");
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

  // Read before the delete: after it there is no row left to learn the path
  // from, and an object nobody can name is an object nobody can remove.
  const documents = await prisma.document.findMany({
    where: { userId: appUser.id },
    select: { storageBucket: true, storagePath: true },
  });

  // Declared out here for the same reason clearChatHistoryAction does it: the
  // count is read after the catch, and a const inside the try is not in scope
  // there.
  let projects: { count: number };

  try {
    [projects] = await prisma.$transaction([
      // First, and independent of everything below it in R0. From R2 a
      // project owns sources that point at documents with SetNull, so taking
      // the projects out before the documents avoids nulling columns on rows
      // that are about to be deleted anyway.
      prisma.researchProject.deleteMany({ where: { userId: appUser.id } }),
      prisma.progressEvent.deleteMany({ where: { userId: appUser.id } }),
      prisma.quizSet.deleteMany({ where: { userId: appUser.id } }),
      prisma.flashcardSet.deleteMany({ where: { userId: appUser.id } }),
      prisma.summary.deleteMany({ where: { userId: appUser.id } }),
      prisma.document.deleteMany({ where: { userId: appUser.id } }),
      prisma.collection.deleteMany({ where: { userId: appUser.id } }),
    ]);
  } catch {
    return {
      message:
        "Could not delete your study data. Nothing was removed — try again in a moment.",
    };
  }

  const storageWarningCount = await removeStoredFiles(documents);

  revalidatePath("/documents");
  revalidatePath("/dashboard");
  revalidatePath("/flashcards");
  revalidatePath("/quizzes");
  revalidatePath("/research");
  revalidatePath("/study-partner");
  revalidatePath("/settings");
  revalidatePath("/", "layout");

  return {
    ok: true,
    deletedCount: documents.length,
    // Counted separately rather than folded into deletedCount: a project is
    // not a document, and the toast names the two apart.
    deletedProjectCount: projects.count,
    storageWarningCount,
  };
}

/**
 * Deletes the account: the study data, the Prisma user, and the Supabase login.
 *
 * The order is deliberate, because the failure directions are not symmetric.
 *
 *   1. Storage, while the user's own session can still authorize the removal.
 *   2. `prisma.user.delete`, which cascades every table — documents included,
 *      as of the migration this phase added.
 *   3. The Supabase auth user, which needs the service role key.
 *
 * Doing 3 before 2 would leave a Prisma row nobody can ever sign in to reach:
 * data the user asked to be destroyed, kept, and now unreachable. This order's
 * failure leaves the opposite — a login with nothing behind it — which leaks
 * nothing and can still be finished by hand. The service role key is checked
 * before any of it, so a missing key refuses the whole thing rather than
 * half-doing it.
 */
export async function deleteAccountAction(
  confirmation: string,
): Promise<DestructiveResult> {
  const appUser = await requireOnboardedAppUser();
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

  const documents = await prisma.document.findMany({
    where: { userId: appUser.id },
    select: { storageBucket: true, storagePath: true },
  });

  const storageWarningCount = await removeStoredFiles(documents);

  try {
    await prisma.user.delete({ where: { id: appUser.id } });
  } catch {
    return {
      message:
        "Could not delete your account. Nothing was removed — try again in a moment.",
    };
  }

  const { error } = await admin.auth.admin.deleteUser(authUser.id);

  if (error) {
    // The data is already gone and only the login remains. Logged because
    // finishing it is an operator's job, and said plainly to the user because
    // "try again" would not describe what is actually left.
    console.error("[deleteAccount] auth user not removed", {
      status: error.status,
      message: error.message,
    });

    return {
      message:
        "Your data was deleted, but the sign-in itself could not be removed. Contact support to finish closing the account.",
    };
  }

  const supabase = await createServerSupabaseClient();
  await supabase.auth.signOut();

  return { ok: true, storageWarningCount };
}
