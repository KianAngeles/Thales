-- AlterTable
ALTER TABLE "UserPreference" ADD COLUMN     "dailyReviewReminder" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "productUpdates" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "reminderHour" INTEGER NOT NULL DEFAULT 19,
ADD COLUMN     "streakAtRisk" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "weeklySummary" BOOLEAN NOT NULL DEFAULT false;
