-- AlterTable
ALTER TABLE "UserPreference" ADD COLUMN     "streakCountsAs" TEXT NOT NULL DEFAULT 'any',
ADD COLUMN     "weeklyGoalDays" INTEGER NOT NULL DEFAULT 5;
