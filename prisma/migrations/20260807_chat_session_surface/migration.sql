-- CreateEnum
CREATE TYPE "ChatSessionSurface" AS ENUM ('WORKSPACE', 'WIDGET');

-- AlterTable
ALTER TABLE "ChatSession"
  ADD COLUMN "surface" "ChatSessionSurface" NOT NULL DEFAULT 'WORKSPACE';

-- CreateIndex
CREATE INDEX "ChatSession_userId_surface_documentId_updatedAt_idx"
  ON "ChatSession"("userId", "surface", "documentId", "updatedAt");
