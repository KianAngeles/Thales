-- CreateEnum
CREATE TYPE "ResearchPaperType" AS ENUM ('THESIS', 'CAPSTONE', 'TERM_PAPER', 'RESEARCH_PROPOSAL');

-- CreateEnum
CREATE TYPE "ResearchLevel" AS ENUM ('SENIOR_HIGH', 'UNDERGRADUATE', 'GRADUATE');

-- CreateEnum
CREATE TYPE "ResearchPhase" AS ENUM ('QUESTION', 'SOURCES', 'SYNTHESIS', 'OUTLINE', 'DRAFT', 'REVIEW');

-- CreateEnum
CREATE TYPE "ResearchTemplate" AS ENUM ('IMRAD', 'FIVE_CHAPTER', 'PROPOSAL');

-- CreateEnum
CREATE TYPE "CitationStyle" AS ENUM ('APA7', 'MLA9', 'IEEE', 'CHICAGO');

-- AlterTable
ALTER TABLE "UserPreference" ADD COLUMN     "researchCitationStyle" TEXT NOT NULL DEFAULT 'APA7';

-- CreateTable
CREATE TABLE "ResearchProject" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "field" TEXT,
    "paperType" "ResearchPaperType" NOT NULL DEFAULT 'THESIS',
    "level" "ResearchLevel" NOT NULL DEFAULT 'UNDERGRADUATE',
    "template" "ResearchTemplate" NOT NULL DEFAULT 'IMRAD',
    "citationStyle" "CitationStyle" NOT NULL DEFAULT 'APA7',
    "phase" "ResearchPhase" NOT NULL DEFAULT 'QUESTION',
    "archivedAt" TIMESTAMP(3),
    "topic" TEXT,
    "researchQuestion" TEXT,
    "subQuestions" JSONB,
    "scope" JSONB,
    "variables" JSONB,
    "hypotheses" JSONB,
    "questionEditedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "ResearchProject_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ResearchProject_userId_updatedAt_idx" ON "ResearchProject"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "ResearchProject_userId_archivedAt_updatedAt_idx" ON "ResearchProject"("userId", "archivedAt", "updatedAt");

-- AddForeignKey
ALTER TABLE "ResearchProject" ADD CONSTRAINT "ResearchProject_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

