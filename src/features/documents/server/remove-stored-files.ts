import "server-only";

import { closeDeletedPasses } from "@/src/features/documents/server/pending-uploads";
import { toMessage } from "@/src/lib/errors";
import { createLogger } from "@/src/lib/logger";
import { createSupabaseAdminClient } from "@/src/lib/supabase/admin";

const log = createLogger("documents.storage");

export type StoredFile = { storageBucket: string | null; storagePath: string | null };

const plural = (count: number) => `${count} stored file${count === 1 ? "" : "s"}`;

/**
 * Remove stored PDFs after their rows are gone. Best effort: a failure is
 * logged (in the message text, which the dev log keeps) and never thrown, so
 * it can't undo the delete that came before it. Returns how many files are
 * still there.
 *
 * A file uploaded in the last few hours may still have a working address, which
 * would accept a new file once this one is gone. Those are replaced by a
 * placeholder instead (`closeDeletedPasses`).
 *
 * The admin client can remove anyone's file, so pass only paths read from rows
 * already checked to belong to this student.
 */
export async function removeStoredDocumentFiles(files: readonly StoredFile[]): Promise<number> {
  const paths = files.flatMap((file) => (file.storageBucket && file.storagePath) || []);
  if (paths.length === 0) return 0;
  try {
    const closed = await closeDeletedPasses(paths);
    return closed.failed + (await removeFilesWithoutPass(files.filter((file) => !closed.paths.has(file.storagePath ?? ""))));
  } catch (error) {
    log.warn(`could not remove ${plural(paths.length)}: ${toMessage(error)}`);
    return paths.length;
  }
}

/** The same, for files that are known to have no pass. */
export async function removeFilesWithoutPass(files: readonly StoredFile[]): Promise<number> {
  const byBucket = new Map<string, string[]>();
  for (const { storageBucket, storagePath } of files) {
    if (!storageBucket || !storagePath) continue;
    byBucket.set(storageBucket, [...(byBucket.get(storageBucket) ?? []), storagePath]);
  }
  // Files not dealt with yet, and files that could not be removed.
  let waiting = [...byBucket.values()].reduce((sum, paths) => sum + paths.length, 0);
  let left = 0;
  if (waiting === 0) return 0;
  try {
    const admin = createSupabaseAdminClient();
    if (!admin) throw new Error("no Supabase service role key is set");
    for (const [bucket, paths] of byBucket) {
      const { error } = await admin.storage.from(bucket).remove(paths);
      waiting -= paths.length;
      if (!error) continue;
      left += paths.length;
      log.warn(`could not remove ${plural(paths.length)} from ${bucket}: ${error.message}`);
    }
  } catch (error) {
    left += waiting;
    log.warn(`could not remove ${plural(waiting)}: ${toMessage(error)}`);
  }
  return left;
}
