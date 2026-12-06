/**
 * One-off cleanup for documents that were left behind before deleting a
 * project removed the PDFs only it used.
 *
 * Finds every document hidden from the Library that nothing uses any more,
 * with the same rule project delete uses
 * (src/features/documents/domain/orphan-documents.mjs), and lists it.
 * Changes nothing unless run with --apply, which deletes those rows (the rule
 * is checked again in the delete) and then their stored files.
 *
 *   npm run cleanup:orphan-documents
 *   npm run cleanup:orphan-documents -- --apply
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";
import { findOrphanedDocuments, orphanedDocumentWhere } from "../src/features/documents/domain/orphan-documents.mjs";

const apply = process.argv.includes("--apply");

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

function describe(row) {
  const size = row.fileSizeBytes ? `${Math.round(row.fileSizeBytes / 1024)} KB` : "no size";
  const file = row.storagePath ? "stored file" : "no stored file";
  return `${row.id}  ${row.createdAt.toISOString().slice(0, 10)}  ${row.origin}  ${size}, ${file}  "${row.title}"`;
}

async function removeFiles(rows) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const byBucket = new Map();
  for (const row of rows) {
    if (row.storageBucket && row.storagePath) byBucket.set(row.storageBucket, [...(byBucket.get(row.storageBucket) ?? []), row.storagePath]);
  }
  if (byBucket.size === 0) return;
  if (!url || !key) {
    console.warn("\nStored files were not removed: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed.");
    return;
  }
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  for (const [bucket, paths] of byBucket) {
    const { error } = await supabase.storage.from(bucket).remove(paths);
    console.log(error ? `Could not remove ${paths.length} file(s) from ${bucket}: ${error.message}` : `Removed ${paths.length} file(s) from ${bucket}.`);
  }
}

async function main() {
  console.log(apply ? "APPLY MODE: matching documents will be deleted.\n" : "DRY RUN: nothing will be changed. Pass --apply to delete.\n");
  const orphans = await findOrphanedDocuments(prisma);
  console.log(`${orphans.length} hidden document(s) that nothing uses:\n`);
  for (const row of orphans) console.log("  " + describe(row));
  if (!apply || orphans.length === 0) return;

  const ids = orphans.map((row) => row.id);
  const deleted = await prisma.$transaction(async (tx) => {
    await tx.document.deleteMany({ where: { id: { in: ids }, ...orphanedDocumentWhere } });
    const left = new Set((await tx.document.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((row) => row.id));
    return orphans.filter((row) => !left.has(row.id));
  });
  console.log(`\nDeleted ${deleted.length} document row(s).`);
  await removeFiles(deleted);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
