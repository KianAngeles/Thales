-- R2: the source library.
--
-- Hand-written, following 20260817000000_collection_quiz_sets and the three
-- Research migrations before it: no shadowDatabaseUrl is configured, so
-- `prisma migrate dev` cannot generate a migration and `prisma migrate diff
-- --from-migrations` fails outright (docs/research/roadmap.md §12, risk 13 —
-- still open, and deliberately not addressed here).
--
-- On the three ALTER TYPE statements below: Postgres will not let a new enum
-- value be *used* in the transaction that adds it, and Prisma runs each
-- migration file in one transaction. Nothing in this file references
-- RESEARCH_SOURCE, RESEARCH_SOURCE_CARD or RESEARCH_SOURCE_READ — no default,
-- no backfill, no comparison — which is what makes them safe here. The four
-- CREATE TYPEs are unrestricted: a type created in this transaction may be used
-- in it. A later phase that adds a value to an existing enum *and* wants it as
-- a column default must split across two migrations.

-- CreateEnum
CREATE TYPE "ResearchSourceState" AS ENUM ('TO_READ', 'READING', 'READ', 'EXCLUDED');

-- CreateEnum
CREATE TYPE "ResearchSourceAccess" AS ENUM ('METADATA_ONLY', 'ABSTRACT_ONLY', 'FULL_TEXT');

-- CreateEnum
CREATE TYPE "ResearchSourceOrigin" AS ENUM ('UPLOAD', 'MANUAL', 'DISCOVERED');

-- CreateEnum
CREATE TYPE "ResearchNoteKind" AS ENUM ('QUOTE', 'PARAPHRASE', 'IDEA', 'GAP', 'QUESTION');

-- AlterEnum
ALTER TYPE "DocumentOrigin" ADD VALUE 'RESEARCH_SOURCE';

-- AlterEnum
ALTER TYPE "UsageFeature" ADD VALUE 'RESEARCH_SOURCE_CARD';

-- AlterEnum
ALTER TYPE "ProgressEventType" ADD VALUE 'RESEARCH_SOURCE_READ';

-- CreateTable
-- The R7 columns ("access", "abstract", "externalSource", "externalId",
-- "externalFetchedAt") ship here even though nothing writes the external ones
-- until R7. Adding an access tier after sources exist would mean backfilling
-- the column that decides whether a source may be cited, onto rows whose full
-- text may no longer be retrievable. See docs/research/data-model.md §5.
CREATE TABLE "ResearchSource" (
    "id" TEXT NOT NULL,
    "authors" JSONB,
    "year" INTEGER,
    "title" TEXT NOT NULL,
    "publication" TEXT,
    "doi" TEXT,
    "url" TEXT,
    "publisher" TEXT,
    "volume" TEXT,
    "issue" TEXT,
    "pages" TEXT,
    "metadataVerified" BOOLEAN NOT NULL DEFAULT false,
    "origin" "ResearchSourceOrigin" NOT NULL DEFAULT 'UPLOAD',
    "access" "ResearchSourceAccess" NOT NULL DEFAULT 'METADATA_ONLY',
    "state" "ResearchSourceState" NOT NULL DEFAULT 'TO_READ',
    "relevance" INTEGER,
    "exclusionReason" TEXT,
    "abstract" TEXT,
    "sourceCard" JSONB,
    "cardModel" TEXT,
    "cardProvider" "AiProvider",
    "cardDegradedGrounding" BOOLEAN NOT NULL DEFAULT false,
    "cardGeneratedAt" TIMESTAMP(3),
    "cardEditedAt" TIMESTAMP(3),
    "externalSource" TEXT,
    "externalId" TEXT,
    "externalFetchedAt" TIMESTAMP(3),
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "documentId" TEXT,

    CONSTRAINT "ResearchSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchNote" (
    "id" TEXT NOT NULL,
    "kind" "ResearchNoteKind" NOT NULL DEFAULT 'IDEA',
    "content" TEXT NOT NULL,
    "pageRef" TEXT,
    "themeTag" TEXT,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sourceId" TEXT,

    CONSTRAINT "ResearchNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ResearchSource_projectId_position_key" ON "ResearchSource"("projectId", "position");

-- CreateIndex
CREATE INDEX "ResearchSource_projectId_state_idx" ON "ResearchSource"("projectId", "state");

-- CreateIndex
CREATE INDEX "ResearchSource_userId_updatedAt_idx" ON "ResearchSource"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "ResearchSource_projectId_access_idx" ON "ResearchSource"("projectId", "access");

-- CreateIndex
CREATE INDEX "ResearchSource_projectId_doi_idx" ON "ResearchSource"("projectId", "doi");

-- CreateIndex
CREATE INDEX "ResearchNote_projectId_createdAt_idx" ON "ResearchNote"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "ResearchNote_sourceId_createdAt_idx" ON "ResearchNote"("sourceId", "createdAt");

-- AddForeignKey
ALTER TABLE "ResearchSource" ADD CONSTRAINT "ResearchSource_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ResearchProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchSource" ADD CONSTRAINT "ResearchSource_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
-- SetNull, not Cascade. Deleting the uploaded PDF must leave the citation
-- standing: the student still read the paper and it still belongs in the
-- reference list. Cascading here would delete citations out of a finished
-- draft. The row falls to METADATA_ONLY, which access-tier.ts derives.
ALTER TABLE "ResearchSource" ADD CONSTRAINT "ResearchSource_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchNote" ADD CONSTRAINT "ResearchNote_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ResearchProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchNote" ADD CONSTRAINT "ResearchNote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchNote" ADD CONSTRAINT "ResearchNote_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "ResearchSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The two CHECK constraints and the trigger from docs/research/data-model.md
-- §6, appended by hand for the reason QuizSet_single_source_check was: Prisma
-- can express none of them.
--
-- Prisma neither generates nor drops objects it cannot see, so all three
-- survive future `migrate dev` runs — but THEY WOULD BE LOST IF THIS MIGRATION
-- HISTORY WERE EVER COLLAPSED INTO A FRESH BASELINE, and must be re-appended by
-- hand if it is. That is the same warning the QuizSet.documentId comment
-- carries, and it is the reason all three are stated in data-model.md §6 as
-- well as here: an object that lives only in a migration file is one squash
-- away from silently disappearing.

-- A source is exactly one of: backed by an uploaded document, discovered
-- externally, or manually entered. It may lose its document later (SetNull),
-- which is why a null documentId is legal for every origin — the origin records
-- where the source came from, not what is still attached to it.
ALTER TABLE "ResearchSource" ADD CONSTRAINT "ResearchSource_origin_check"
  CHECK (
    ("origin" = 'DISCOVERED' AND "externalSource" IS NOT NULL)
    OR ("origin" <> 'DISCOVERED' AND "externalSource" IS NULL)
  );

-- A source with no readable text cannot claim a readable tier. access is
-- derived in access-tier.ts and never settable, so this is the backstop for a
-- bug in that derivation rather than for a hostile client: FULL_TEXT without a
-- document would let a source into grounded synthesis with nothing to ground
-- it, which is the one failure that teaches a student something false.
ALTER TABLE "ResearchSource" ADD CONSTRAINT "ResearchSource_access_check"
  CHECK (
    "access" <> 'FULL_TEXT' OR "documentId" IS NOT NULL
  );

-- The mechanism behind the SetNull above.
--
-- data-model.md §3 says a source "drops to METADATA_ONLY" when its document
-- clears. Nothing performed that write: a foreign-key action sets the column it
-- names and no other, so SET NULL left "access" at FULL_TEXT and the row failed
-- the constraint directly above — which made deleting a Document that backed a
-- full-text source fail outright. This trigger is what makes that sentence
-- true, and it is why the constraint can stay strict.
--
-- METADATA_ONLY rather than the tier the row might still qualify for: a source
-- keeping an abstract is really ABSTRACT_ONLY, and deciding that here would put
-- a second implementation of the tier rule in SQL, beside access-tier.ts. The
-- floor is always safe — it under-claims, never over-claims — and the
-- application re-derives the higher tier on its next write.
--
-- BEFORE UPDATE only, deliberately. On INSERT the CHECK should reject the row:
-- a caller inserting FULL_TEXT with no document has a bug, and silently
-- rewriting the row would hide it.
CREATE OR REPLACE FUNCTION "research_source_downgrade_access"()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."documentId" IS NULL AND NEW."access" = 'FULL_TEXT' THEN
    NEW."access" := 'METADATA_ONLY';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ResearchSource_access_downgrade"
  BEFORE UPDATE ON "ResearchSource"
  FOR EACH ROW
  EXECUTE FUNCTION "research_source_downgrade_access"();
