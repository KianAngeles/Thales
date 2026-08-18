-- Cross-document study: a quiz can now be generated from a whole collection.
--
-- Hand-written rather than generated. `prisma migrate dev` emits
-- `ADD COLUMN "userId" TEXT NOT NULL` for the three study-artifact tables,
-- which fails against existing rows; the add-nullable / backfill / SET NOT NULL
-- trio below is the safe equivalent. The CHECK at the end cannot be expressed
-- in schema.prisma at all.

-- 1. Denormalized ownership on the three study-artifact tables.
--    Purely additive: ownership was previously reached through the document,
--    which a collection-backed quiz cannot satisfy.
ALTER TABLE "Summary"      ADD COLUMN "userId" TEXT;
ALTER TABLE "FlashcardSet" ADD COLUMN "userId" TEXT;
ALTER TABLE "QuizSet"      ADD COLUMN "userId" TEXT;

UPDATE "Summary" s      SET "userId" = d."userId" FROM "Document" d WHERE d."id" = s."documentId";
UPDATE "FlashcardSet" f SET "userId" = d."userId" FROM "Document" d WHERE d."id" = f."documentId";
UPDATE "QuizSet" q      SET "userId" = d."userId" FROM "Document" d WHERE d."id" = q."documentId";

ALTER TABLE "Summary"      ALTER COLUMN "userId" SET NOT NULL;
ALTER TABLE "FlashcardSet" ALTER COLUMN "userId" SET NOT NULL;
ALTER TABLE "QuizSet"      ALTER COLUMN "userId" SET NOT NULL;

ALTER TABLE "Summary" ADD CONSTRAINT "Summary_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FlashcardSet" ADD CONSTRAINT "FlashcardSet_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QuizSet" ADD CONSTRAINT "QuizSet_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "Summary_userId_updatedAt_idx"      ON "Summary"("userId", "updatedAt");
CREATE INDEX "FlashcardSet_userId_updatedAt_idx" ON "FlashcardSet"("userId", "updatedAt");
CREATE INDEX "QuizSet_userId_updatedAt_idx"      ON "QuizSet"("userId", "updatedAt");

-- 2. A quiz can now hang off a collection instead of a document.
--    Postgres btree unique indexes are NULLS DISTINCT by default, so any
--    number of rows may leave collectionId (or documentId) null.
ALTER TABLE "QuizSet" ALTER COLUMN "documentId" DROP NOT NULL;
ALTER TABLE "QuizSet" ADD COLUMN "collectionId" TEXT;
ALTER TABLE "QuizSet" ADD COLUMN "sourceDocumentIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE UNIQUE INDEX "QuizSet_collectionId_key" ON "QuizSet"("collectionId");
ALTER TABLE "QuizSet" ADD CONSTRAINT "QuizSet_collectionId_fkey"
  FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3. Exactly one source, enforced by the database.
--    Without this, a bug could leave both FKs null: a row invisible to every
--    ownership query, un-renderable and un-deletable through the UI.
--    Prisma neither generates nor drops constraints it cannot see, so this
--    survives future `migrate dev` runs — but it would be lost if the
--    migration history were ever collapsed into a fresh baseline.
ALTER TABLE "QuizSet" ADD CONSTRAINT "QuizSet_single_source_check"
  CHECK (num_nonnulls("documentId", "collectionId") = 1);
