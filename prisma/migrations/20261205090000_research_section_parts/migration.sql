-- Research piece 2a: parts inside chapters.
--
-- Hand-written, like every Research migration before it: no shadowDatabaseUrl
-- is configured, so `prisma migrate dev` cannot generate it (handoff.md,
-- roadmap.md §12 risk 13). Apply with `prisma migrate deploy`.
-- test/research-section-parts-sql.test.ts executes this file and down.sql.
--
-- A part is a ResearchSection row whose parentId points at its chapter; a
-- chapter is a row with parentId NULL and holds no writing
-- (docs/superpowers/specs/2026-12-04-research-chat-workspace-design.md §2).
--
-- **Existing sections become parts in place.** A new chapter row is inserted
-- above each one, taking its title, slot, brief and word target; the section
-- itself becomes that chapter's "Chapter opening" part. Its id never changes,
-- so its student text, AI text, provenance, notes, source assignments and deep
-- links stay exactly where they are. Moving the content to a new row instead
-- would have the provenance trigger stamp aiFirstUsedAt afresh.
--
-- **The provenance trigger is off for this file's own writes.** It stamps
-- aiFirstUsedAt on any UPDATE of a row with AI text and no stamp, and raises
-- aiStrongestMode to aiContentMode. A legacy row in that state must not be
-- re-dated by a migration that only moves it, so the trigger is disabled for
-- the statements below and enabled again at the end, inside the same
-- transaction.
--
-- **Order stays one flat, contiguous, project-wide sequence**: chapter k (by
-- its section's original order) lands on 2k and its part on 2k + 1, so
-- @@unique([projectId, order]) and every `orderBy: order` keep working. Rows
-- are parked on negative orders first because that unique index is not
-- deferrable.
--
-- **Reversing it:** down.sql beside this file (Prisma's documented place for a
-- down migration; Prisma itself ignores it). It works until the first
-- part-level change and refuses, changing nothing, after that:
--
--   npx prisma db execute --file prisma/migrations/20261205090000_research_section_parts/down.sql
--   npx prisma migrate resolve --rolled-back 20261205090000_research_section_parts
--
-- then deploy the code from before this migration.

-- AlterTable
ALTER TABLE "ResearchSection" ADD COLUMN "parentId" TEXT,
ADD COLUMN "format" TEXT;

-- CreateIndex
CREATE INDEX "ResearchSection_projectId_parentId_idx" ON "ResearchSection"("projectId", "parentId");

-- AddForeignKey
-- Restrict: the database never cascades a chapter delete into student writing.
-- The delete action removes a chapter's parts explicitly, after the student
-- has confirmed how many of them hold writing.
ALTER TABLE "ResearchSection" ADD CONSTRAINT "ResearchSection_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "ResearchSection"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "ResearchSection" DISABLE TRIGGER "ResearchSection_ai_provenance";

-- One plan row per existing section: the chapter id it gets (deterministic and
-- cuid-shaped, so the id validators the app applies accept it) and its rank in
-- its project.
CREATE TEMP TABLE "_research_section_parts_plan" AS
SELECT "id" AS "partId",
       'c' || substr(md5('research-chapter:' || "id"), 1, 24) AS "chapterId",
       (ROW_NUMBER() OVER (PARTITION BY "projectId" ORDER BY "order", "id") - 1)::INTEGER AS "k"
FROM "ResearchSection";

UPDATE "ResearchSection" SET "order" = -1 - "order";

INSERT INTO "ResearchSection"
  ("id", "slot", "title", "order", "brief", "wordTarget", "generationCount", "briefEditedAt",
   "createdAt", "updatedAt", "projectId", "userId")
SELECT plan."chapterId", s."slot", s."title", 2 * plan."k", s."brief", s."wordTarget",
       s."generationCount", s."briefEditedAt", s."createdAt", CURRENT_TIMESTAMP, s."projectId", s."userId"
FROM "_research_section_parts_plan" plan
JOIN "ResearchSection" s ON s."id" = plan."partId";

-- The brief moves to the chapter: parts inherit their chapter's brief as
-- drafting context, and a copy left here would shadow the chapter's after its
-- next regeneration.
UPDATE "ResearchSection" s
SET "parentId" = plan."chapterId",
    "title" = 'Chapter opening',
    "slot" = 'opening',
    "order" = 2 * plan."k" + 1,
    "brief" = NULL,
    "briefEditedAt" = NULL,
    "generationCount" = 0
FROM "_research_section_parts_plan" plan
WHERE s."id" = plan."partId";

DROP TABLE "_research_section_parts_plan";

ALTER TABLE "ResearchSection" ENABLE TRIGGER "ResearchSection_ai_provenance";
