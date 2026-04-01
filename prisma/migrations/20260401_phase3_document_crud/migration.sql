ALTER TABLE "Document"
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "Document_userId_updatedAt_idx" ON "Document"("userId", "updatedAt");
