import "server-only";

import { createLogger } from "@/src/lib/logger";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";

const log = createLogger("documents.storage");

export type StoredFile = { storageBucket: string | null; storagePath: string | null };

const plural = (count: number) => `${count} stored file${count === 1 ? "" : "s"}`;

/**
 * Remove stored PDFs after their rows are gone. Best effort: a failure is
 * logged (in the message text, which the dev log keeps) and never thrown, so
 * it can't undo the delete that came before it.
 */
export async function removeStoredDocumentFiles(files: readonly StoredFile[]) {
  const byBucket = new Map<string, string[]>();
  for (const { storageBucket, storagePath } of files) {
    if (!storageBucket || !storagePath) continue;
    byBucket.set(storageBucket, [...(byBucket.get(storageBucket) ?? []), storagePath]);
  }
  if (byBucket.size === 0) return;
  try {
    const supabase = await createServerSupabaseClient();
    for (const [bucket, paths] of byBucket) {
      const { error } = await supabase.storage.from(bucket).remove(paths);
      if (error) log.warn(`could not remove ${plural(paths.length)} from ${bucket}: ${error.message}`);
    }
  } catch (error) {
    const count = [...byBucket.values()].reduce((sum, paths) => sum + paths.length, 0);
    log.warn(`could not remove ${plural(count)}: ${error instanceof Error ? error.message : "unknown error"}`);
  }
}
