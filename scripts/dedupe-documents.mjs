/**
 * One-time cleanup for documents that were stored more than once before
 * uploads were deduplicated by content hash.
 *
 * Backfills Document.contentHash by hashing each stored PDF, then for every
 * group of identical files keeps the oldest document, repoints anything
 * referencing the duplicates at the keeper, and removes the extra rows and
 * their storage objects.
 *
 * Reports what it would do and changes nothing unless run with --apply:
 *
 *   node scripts/dedupe-documents.mjs
 *   node scripts/dedupe-documents.mjs --apply
 */
import { createHash } from "node:crypto";
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";
import { databaseConnection } from "../src/lib/db/connection.mjs";

const apply = process.argv.includes("--apply");

const prisma = new PrismaClient({
  adapter: new PrismaPg(databaseConnection(process.env.DATABASE_URL)),
});

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

function formatDocument(document) {
  return `${document.title} (${document.origin}, ${document.createdAt.toISOString().slice(0, 10)})`;
}

async function main() {
  console.log(apply ? "APPLY MODE — changes will be written.\n" : "DRY RUN — nothing will be changed. Pass --apply to commit.\n");

  const documents = await prisma.document.findMany({
    where: {
      storagePath: { not: null },
      storageBucket: { not: null },
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      title: true,
      origin: true,
      userId: true,
      contentHash: true,
      storageBucket: true,
      storagePath: true,
      createdAt: true,
    },
  });

  console.log(`Found ${documents.length} stored PDFs.\n`);

  // Hash whatever is still missing one, so grouping can see every file.
  const hashed = [];
  let unreadable = 0;

  for (const document of documents) {
    let contentHash = document.contentHash;

    if (!contentHash) {
      const { data, error } = await supabase.storage
        .from(document.storageBucket)
        .download(document.storagePath);

      if (error || !data) {
        console.log(`  ! Could not read ${formatDocument(document)} — skipping.`);
        unreadable += 1;
        continue;
      }

      contentHash = createHash("sha256")
        .update(new Uint8Array(await data.arrayBuffer()))
        .digest("hex");
    }

    hashed.push({ ...document, contentHash, hadHash: Boolean(document.contentHash) });
  }

  const groups = new Map();

  for (const document of hashed) {
    const key = `${document.userId}:${document.contentHash}`;
    groups.set(key, [...(groups.get(key) ?? []), document]);
  }

  const duplicateGroups = [...groups.values()].filter((group) => group.length > 1);
  const uniqueGroups = [...groups.values()].filter((group) => group.length === 1);

  console.log(
    `${uniqueGroups.length} unique files, ${duplicateGroups.length} with duplicates ` +
      `(${duplicateGroups.reduce((total, group) => total + group.length - 1, 0)} extra copies).\n`,
  );

  for (const group of duplicateGroups) {
    const [keeper, ...extras] = group;
    console.log(`"${keeper.title}"`);
    console.log(`  keep   ${formatDocument(keeper)}`);

    for (const extra of extras) {
      const references = await prisma.chatMessage.count({
        where: { attachedDocumentId: extra.id },
      });
      const sessions = await prisma.chatSession.count({
        where: { documentId: extra.id },
      });
      console.log(
        `  merge  ${formatDocument(extra)} — ${references} messages, ${sessions} chats point at it`,
      );
    }
    console.log("");
  }

  if (!apply) {
    console.log("Dry run complete. Re-run with --apply to make these changes.");
    return;
  }

  let removed = 0;

  for (const group of duplicateGroups) {
    const [keeper, ...extras] = group;

    for (const extra of extras) {
      // Move references onto the keeper first so nothing is orphaned by the
      // delete, then free the hash before claiming it for the keeper.
      await prisma.chatMessage.updateMany({
        where: { attachedDocumentId: extra.id },
        data: { attachedDocumentId: keeper.id },
      });
      await prisma.chatSession.updateMany({
        where: { documentId: extra.id },
        data: { documentId: keeper.id },
      });
      // Cascades on document delete, so this history would vanish with it.
      await prisma.progressEvent.updateMany({
        where: { documentId: extra.id },
        data: { documentId: keeper.id },
      });

      await prisma.document.delete({ where: { id: extra.id } });

      // A recent upload's address would accept a new file once this one is gone,
      // so the app's own sweep removes that file later.
      const recent = await prisma.pendingUpload.count({ where: { storagePath: extra.storagePath } });
      const { error } = recent
        ? { error: null }
        : await supabase.storage.from(extra.storageBucket).remove([extra.storagePath]);

      if (error) {
        console.log(`  ! Removed ${extra.id} but its file stayed in storage: ${error.message}`);
      }

      removed += 1;
    }

    // A duplicate that had been kept only for a chat is now part of the
    // library if any copy in the group was.
    const shouldBeLibrary = group.some((document) => document.origin === "LIBRARY");

    await prisma.document.update({
      where: { id: keeper.id },
      data: {
        contentHash: keeper.contentHash,
        ...(shouldBeLibrary && keeper.origin !== "LIBRARY" ? { origin: "LIBRARY" } : {}),
      },
    });
  }

  // Backfill the hash for everything that never had a duplicate.
  let backfilled = 0;

  for (const group of uniqueGroups) {
    const [document] = group;

    if (document.hadHash) {
      continue;
    }

    await prisma.document.update({
      where: { id: document.id },
      data: { contentHash: document.contentHash },
    });
    backfilled += 1;
  }

  console.log(`Removed ${removed} duplicate documents.`);
  console.log(`Backfilled ${backfilled} content hashes.`);

  if (unreadable > 0) {
    console.log(`${unreadable} documents could not be read from storage and were left alone.`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
