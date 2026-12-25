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
import { attachedDocumentIds, findOrphanedDocuments, orphanedDocumentWhere } from "../src/features/documents/domain/orphan-documents.mjs";
import { databaseConnection } from "../src/lib/db/connection.mjs";

const apply = process.argv.includes("--apply");

const prisma = new PrismaClient({
  adapter: new PrismaPg(databaseConnection(process.env.DATABASE_URL)),
});

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function describe(row) {
  const size = row.fileSizeBytes ? `${Math.round(row.fileSizeBytes / 1024)} KB` : "no size";
  const file = row.storageBucket && row.storagePath ? `${row.storageBucket}:${row.storagePath}` : "no stored file";
  return `${row.id}  ${row.createdAt.toISOString().slice(0, 10)}  ${row.origin}  ${size}  user ${row.userId}  "${row.title}"\n    ${file}`;
}

async function removeFiles(rows) {
  // A file uploaded in the last few hours may have an address that would accept
  // a new file once this one is gone. The app's own sweep removes those later.
  const passes = await prisma.pendingUpload.findMany({
    where: { storagePath: { in: rows.flatMap((row) => row.storagePath ?? []) } }, select: { storagePath: true },
  });
  const recent = new Set(passes.map((pass) => pass.storagePath));
  if (recent.size > 0) console.log(`Left ${recent.size} recently uploaded file(s) for the app to remove.`);
  const byBucket = new Map();
  for (const row of rows) {
    if (recent.has(row.storagePath)) continue;
    if (row.storageBucket && row.storagePath) byBucket.set(row.storageBucket, [...(byBucket.get(row.storageBucket) ?? []), row.storagePath]);
  }
  if (byBucket.size === 0) return;
  const supabase = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  for (const [bucket, paths] of byBucket) {
    const { error } = await supabase.storage.from(bucket).remove(paths);
    console.log(error ? `Could not remove ${paths.length} file(s) from ${bucket}: ${error.message}` : `Removed ${paths.length} file(s) from ${bucket}.`);
  }
}

async function main() {
  // Checked before anything is deleted: rows removed without their files
  // would leave storage objects nothing points at any more.
  if (apply && (!supabaseUrl || !serviceRoleKey)) {
    console.error("--apply needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to remove stored files. Nothing was changed.");
    process.exitCode = 1;
    return;
  }
  console.log(apply ? "APPLY MODE: matching documents will be deleted.\n" : "DRY RUN: nothing will be changed. Pass --apply to delete.\n");
  const orphans = await findOrphanedDocuments(prisma);
  console.log(`${orphans.length} hidden document(s) that nothing uses:\n`);
  for (const row of orphans) console.log("  " + describe(row));
  if (!apply || orphans.length === 0) return;

  const ids = orphans.map((row) => row.id);
  const deleted = await prisma.$transaction(async (tx) => {
    // Attachments have no foreign key, so the rule's `where` can't see them: read them again.
    const attached = await attachedDocumentIds(tx, ids);
    await tx.document.deleteMany({ where: { id: { in: ids.filter((id) => !attached.has(id)) }, ...orphanedDocumentWhere } });
    const left = new Set((await tx.document.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((row) => row.id));
    return orphans.filter((row) => !left.has(row.id));
  }, { timeout: 30_000 });
  console.log(`\nDeleted ${deleted.length} document row(s).`);
  await removeFiles(deleted);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
