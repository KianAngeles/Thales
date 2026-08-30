-- AlterTable
ALTER TABLE "Flashcard" ADD COLUMN     "firstReviewedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "UserPreference" ADD COLUMN     "dailyReviewTarget" INTEGER NOT NULL DEFAULT 20,
ADD COLUMN     "defaultQuizLength" TEXT NOT NULL DEFAULT 'all',
ADD COLUMN     "defaultQuizMode" TEXT NOT NULL DEFAULT 'standard',
ADD COLUMN     "newCardsPerDay" INTEGER NOT NULL DEFAULT 10,
ADD COLUMN     "revealAnswers" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "shuffleQuestions" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE INDEX "Flashcard_firstReviewedAt_idx" ON "Flashcard"("firstReviewedAt");
