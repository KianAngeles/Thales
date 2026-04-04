CREATE TYPE "ProgressEventType" AS ENUM (
    'SUMMARY_SAVED',
    'FLASHCARDS_SAVED',
    'QUIZ_SAVED',
    'QUIZ_COMPLETED'
);

CREATE TABLE "ProgressEvent" (
    "id" TEXT NOT NULL,
    "type" "ProgressEventType" NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "documentId" TEXT,

    CONSTRAINT "ProgressEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ProgressEvent_userId_createdAt_idx"
ON "ProgressEvent"("userId", "createdAt");

CREATE INDEX "ProgressEvent_userId_type_createdAt_idx"
ON "ProgressEvent"("userId", "type", "createdAt");

CREATE INDEX "ProgressEvent_documentId_createdAt_idx"
ON "ProgressEvent"("documentId", "createdAt");

ALTER TABLE "ProgressEvent"
ADD CONSTRAINT "ProgressEvent_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProgressEvent"
ADD CONSTRAINT "ProgressEvent_documentId_fkey"
FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
