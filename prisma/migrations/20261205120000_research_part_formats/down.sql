-- Reverses 20261205120000_research_part_formats. Run with
--   npx prisma db execute --file prisma/migrations/20261205120000_research_part_formats/down.sql
--   npx prisma migrate resolve --rolled-back 20261205120000_research_part_formats
-- then deploy the code from before piece 2b. Drops each part's chosen
-- beneficiaries, the record of which format produced its AI text, and any
-- Conceptual Framework diagram; the AI text itself and every format choice
-- (the `format` column, from piece 2a) stay.

ALTER TABLE "ResearchSection"
  DROP COLUMN "aiDiagram",
  DROP COLUMN "aiContentFormat",
  DROP COLUMN "formatOptions";
