-- AlterEnum
ALTER TYPE "ProgressEventType" ADD VALUE 'FLASHCARDS_REVIEWED';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "timeZone" TEXT;
