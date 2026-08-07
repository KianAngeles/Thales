-- AlterTable
ALTER TABLE "Document" ADD COLUMN "contentHash" TEXT;

-- CreateIndex
-- Existing rows carry NULL, and Postgres treats NULLs as distinct, so this
-- can be added without backfilling first.
CREATE UNIQUE INDEX "Document_userId_contentHash_key" ON "Document"("userId", "contentHash");
