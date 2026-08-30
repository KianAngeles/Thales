-- AlterTable
ALTER TABLE "UserPreference" ADD COLUMN     "askAboutSelection" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "floatingAskWidget" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "grounding" TEXT NOT NULL DEFAULT 'balanced',
ADD COLUMN     "preferredProvider" TEXT NOT NULL DEFAULT 'GEMINI';
