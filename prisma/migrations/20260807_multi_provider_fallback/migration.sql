-- CreateEnum
CREATE TYPE "DocumentExtractionStatus" AS ENUM ('PENDING', 'READY', 'INSUFFICIENT', 'FAILED');

-- CreateEnum
CREATE TYPE "ChatReplyProvider" AS ENUM ('GEMINI', 'GROQ', 'OPENROUTER');

-- AlterTable
ALTER TABLE "Document"
  ADD COLUMN "extractedText" TEXT,
  ADD COLUMN "extractionStatus" "DocumentExtractionStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "extractionCharCount" INTEGER,
  ADD COLUMN "extractedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ChatMessage"
  ADD COLUMN "provider" "ChatReplyProvider",
  ADD COLUMN "degradedGrounding" BOOLEAN NOT NULL DEFAULT false;
