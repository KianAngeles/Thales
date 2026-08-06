-- CreateEnum
CREATE TYPE "DocumentOrigin" AS ENUM ('LIBRARY', 'CHAT_ATTACHMENT');

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "origin" "DocumentOrigin" NOT NULL DEFAULT 'LIBRARY';
