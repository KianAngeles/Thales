-- R3: synthesis artifacts, and the project chat.
--
-- Hand-written, following the five Research migrations before it: no
-- shadowDatabaseUrl is configured, so `prisma migrate dev` cannot generate a
-- migration and `prisma migrate diff --from-migrations` fails outright
-- (docs/research/roadmap.md §12, risk 13 — still open).
--
-- Three ALTER TYPEs here, and data-model.md §5 warns specifically that R3 adds
-- enum values later columns default to. Nothing in this file uses any of them:
-- ChatSession.mode keeps its GENERAL default, no column defaults to
-- RESEARCH_SYNTHESIS or RESEARCH_SYNTHESIS_SAVED, and there is no backfill. A
-- newly CREATE'd type is unrestricted, so ResearchArtifactKind may be used as a
-- column type in the same transaction; AiProvider already existed. That is what
-- keeps this one file rather than two.

-- CreateEnum
CREATE TYPE "ResearchArtifactKind" AS ENUM ('LITERATURE_MATRIX', 'THEME_MAP', 'CONTRADICTIONS', 'GAP_ANALYSIS', 'OUTLINE', 'DEFENSE_QUESTIONS', 'READINESS_REPORT');

-- AlterEnum
ALTER TYPE "ChatSessionMode" ADD VALUE 'RESEARCH';

-- AlterEnum
ALTER TYPE "UsageFeature" ADD VALUE 'RESEARCH_SYNTHESIS';

-- AlterEnum
ALTER TYPE "ProgressEventType" ADD VALUE 'RESEARCH_SYNTHESIS_SAVED';

-- AlterTable
-- ChatSession's second nullable parent. At most one of documentId /
-- researchProjectId is set, and `mode` agrees with which — enforced in the
-- action layer, not by a CHECK, because unlike QuizSet a mislabelled session
-- renders in the wrong list rather than teaching a student something false
-- (data-model.md §4).
ALTER TABLE "ChatSession" ADD COLUMN     "researchProjectId" TEXT;

-- CreateTable
-- "sourceIds" is a text array rather than a relation, for the reason
-- QuizSet.sourceDocumentIds gives: a source deleted later must leave its id
-- behind rather than rewrite what this artifact was made of. Comparing it
-- against the project's current FULL_TEXT + READ sources is exactly how
-- staleness is computed on read — no job, no stored flag, nothing to drift.
CREATE TABLE "ResearchArtifact" (
    "id" TEXT NOT NULL,
    "kind" "ResearchArtifactKind" NOT NULL,
    "content" JSONB NOT NULL,
    "model" TEXT NOT NULL,
    "provider" "AiProvider",
    "degradedGrounding" BOOLEAN NOT NULL DEFAULT false,
    "generationCount" INTEGER NOT NULL DEFAULT 1,
    "editedAt" TIMESTAMP(3),
    "sourceIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "ResearchArtifact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- One live artifact of each kind per project, the same one-per-parent rule
-- Summary, FlashcardSet and QuizSet already follow. Regeneration overwrites
-- rather than accumulating history.
CREATE UNIQUE INDEX "ResearchArtifact_projectId_kind_key" ON "ResearchArtifact"("projectId", "kind");

-- CreateIndex
CREATE INDEX "ResearchArtifact_userId_updatedAt_idx" ON "ResearchArtifact"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "ChatSession_researchProjectId_updatedAt_idx" ON "ChatSession"("researchProjectId", "updatedAt");

-- AddForeignKey
ALTER TABLE "ResearchArtifact" ADD CONSTRAINT "ResearchArtifact_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ResearchProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchArtifact" ADD CONSTRAINT "ResearchArtifact_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
-- Cascade, not SetNull: a project chat is about the project, and a thread that
-- outlived its project would be a conversation about nothing. This is the
-- opposite of ResearchSource.documentId, where the citation has to survive.
ALTER TABLE "ChatSession" ADD CONSTRAINT "ChatSession_researchProjectId_fkey" FOREIGN KEY ("researchProjectId") REFERENCES "ResearchProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
