-- CreateEnum
CREATE TYPE "UsageFeature" AS ENUM ('CHAT', 'SUMMARY', 'FLASHCARDS', 'QUIZ', 'COLLECTION_QUIZ', 'REMEDIATION_FLASHCARDS');

-- CreateEnum
CREATE TYPE "UsageEntryStatus" AS ENUM ('RESERVED', 'SETTLED', 'RELEASED', 'EXPIRED');

-- CreateTable
CREATE TABLE "UsagePeriod" (
    "id" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "allowanceCredits" INTEGER NOT NULL DEFAULT 1000,
    "geminiRequestAllowance" INTEGER NOT NULL DEFAULT 18,
    "spentCredits" INTEGER NOT NULL DEFAULT 0,
    "reservedCredits" INTEGER NOT NULL DEFAULT 0,
    "geminiRequests" INTEGER NOT NULL DEFAULT 0,
    "turnCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "UsagePeriod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UsageEntry" (
    "id" TEXT NOT NULL,
    "feature" "UsageFeature" NOT NULL,
    "status" "UsageEntryStatus" NOT NULL DEFAULT 'RESERVED',
    "estimatedCredits" INTEGER NOT NULL,
    "actualCredits" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "tokensMeasured" BOOLEAN NOT NULL DEFAULT false,
    "provider" "AiProvider",
    "model" TEXT,
    "geminiCalls" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),
    "periodId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "UsageEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UsagePeriod_userId_periodEnd_idx" ON "UsagePeriod"("userId", "periodEnd");

-- CreateIndex
CREATE UNIQUE INDEX "UsagePeriod_userId_dayKey_key" ON "UsagePeriod"("userId", "dayKey");

-- CreateIndex
CREATE INDEX "UsageEntry_userId_createdAt_idx" ON "UsageEntry"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "UsageEntry_periodId_feature_idx" ON "UsageEntry"("periodId", "feature");

-- CreateIndex
CREATE INDEX "UsageEntry_status_expiresAt_idx" ON "UsageEntry"("status", "expiresAt");

-- AddForeignKey
ALTER TABLE "UsagePeriod" ADD CONSTRAINT "UsagePeriod_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageEntry" ADD CONSTRAINT "UsageEntry_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "UsagePeriod"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageEntry" ADD CONSTRAINT "UsageEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
