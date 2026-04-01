CREATE TABLE "Summary" (
  "id" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "generationCount" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "documentId" TEXT NOT NULL,

  CONSTRAINT "Summary_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Summary_documentId_key" ON "Summary"("documentId");

ALTER TABLE "Summary"
ADD CONSTRAINT "Summary_documentId_fkey"
FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
