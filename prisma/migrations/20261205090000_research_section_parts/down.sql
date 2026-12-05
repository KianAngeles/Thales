-- Down migration for 20261205090000_research_section_parts.
--
-- Prisma does not run this file. To reverse the migration:
--
--   npx prisma db execute --file prisma/migrations/20261205090000_research_section_parts/down.sql
--   npx prisma migrate resolve --rolled-back 20261205090000_research_section_parts
--
-- then deploy the code from before the migration.
--
-- Each "Chapter opening" part becomes a plain section again, taking back its
-- chapter's title, slot and brief (including a brief regenerated after the
-- migration), and the chapter rows are deleted. The provenance trigger is off
-- for these writes, as it was on the way up, so no aiFirstUsedAt is touched.
--
-- **Reversible until the first part-level change, and no further**
-- (spec, "Calls made during the builder check"). Once a part has been added,
-- renamed, given a format or deleted, or a chapter holds anything, putting the
-- old shape back would lose or merge the student's work. The guard below
-- refuses with an error and changes nothing; fixes go forward from there.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "ResearchSection" part
    WHERE part."parentId" IS NOT NULL
      AND (part."title" <> 'Chapter opening' OR part."slot" <> 'opening' OR part."format" IS NOT NULL)
  ) OR EXISTS (
    SELECT 1 FROM "ResearchSection" chapter
    WHERE chapter."parentId" IS NULL
      AND (
        (SELECT COUNT(*) FROM "ResearchSection" part WHERE part."parentId" = chapter."id") <> 1
        OR chapter."studentContent" <> '' OR chapter."aiContent" <> '' OR chapter."format" IS NOT NULL
        OR EXISTS (SELECT 1 FROM "ResearchNote" note WHERE note."sectionId" = chapter."id")
        OR EXISTS (SELECT 1 FROM "_SectionSources" link WHERE link."A" = chapter."id")
      )
  ) THEN
    RAISE EXCEPTION 'The outline has part-level changes; this migration can no longer be reversed. Fix forward instead.';
  END IF;
END $$;

ALTER TABLE "ResearchSection" DISABLE TRIGGER "ResearchSection_ai_provenance";

CREATE TEMP TABLE "_research_section_parts_down" AS
SELECT part."id" AS "partId", chapter."id" AS "chapterId", chapter."title", chapter."slot",
       chapter."brief", chapter."briefEditedAt", chapter."generationCount",
       (ROW_NUMBER() OVER (PARTITION BY part."projectId" ORDER BY part."order") - 1)::INTEGER AS "k"
FROM "ResearchSection" part
JOIN "ResearchSection" chapter ON chapter."id" = part."parentId";

UPDATE "ResearchSection" SET "order" = -1 - "order";

UPDATE "ResearchSection" s
SET "parentId" = NULL,
    "title" = plan."title",
    "slot" = plan."slot",
    "brief" = plan."brief",
    "briefEditedAt" = plan."briefEditedAt",
    "generationCount" = plan."generationCount",
    "order" = plan."k"
FROM "_research_section_parts_down" plan
WHERE s."id" = plan."partId";

DELETE FROM "ResearchSection" WHERE "id" IN (SELECT "chapterId" FROM "_research_section_parts_down");

DROP TABLE "_research_section_parts_down";

ALTER TABLE "ResearchSection" ENABLE TRIGGER "ResearchSection_ai_provenance";

ALTER TABLE "ResearchSection" DROP CONSTRAINT "ResearchSection_parentId_fkey";

DROP INDEX "ResearchSection_projectId_parentId_idx";

ALTER TABLE "ResearchSection" DROP COLUMN "parentId",
DROP COLUMN "format";
