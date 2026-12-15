-- CreateEnum
CREATE TYPE "ChatReplyFlagReason" AS ENUM ('NOT_WHAT_PAPER_SAYS', 'NO_SOURCE', 'WRONG_PAPER', 'UNCLEAR', 'OTHER');

-- CreateTable
CREATE TABLE "ChatReplyFlag" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" "ChatReplyFlagReason" NOT NULL,
    "note" TEXT,
    "question" TEXT NOT NULL,
    "replyText" TEXT NOT NULL,
    "sourceIds" TEXT[],
    "provider" "AiProvider",
    "model" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatReplyFlag_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChatReplyFlag_messageId_key" ON "ChatReplyFlag"("messageId");

-- CreateIndex
CREATE INDEX "ChatReplyFlag_createdAt_idx" ON "ChatReplyFlag"("createdAt");

-- CreateIndex
CREATE INDEX "ChatReplyFlag_reason_createdAt_idx" ON "ChatReplyFlag"("reason", "createdAt");

-- AddForeignKey
ALTER TABLE "ChatReplyFlag" ADD CONSTRAINT "ChatReplyFlag_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatReplyFlag" ADD CONSTRAINT "ChatReplyFlag_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
