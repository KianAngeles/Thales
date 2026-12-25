-- Research piece 2b: part formats.
--
-- Hand-written, like every Research migration before it: no shadowDatabaseUrl
-- is configured, so `prisma migrate dev` cannot generate it. Apply with
-- `prisma migrate deploy`. test/research-part-formats-sql.test.ts executes this
-- file and down.sql.
--
-- Three nullable columns with no default, so no existing row is rewritten and
-- the provenance trigger (which fires on UPDATE) never sees this migration:
--
-- - formatOptions:   the chosen format's options (Per beneficiary's groups).
-- - aiContentFormat: which format produced the current aiContent.
-- - aiDiagram:       the Conceptual Framework diagram that came with it.
--
-- `format` itself was added by 20261205090000_research_section_parts.
--
-- Down: down.sql drops the three columns. Nothing else depends on them.

ALTER TABLE "ResearchSection"
  ADD COLUMN "formatOptions" JSONB,
  ADD COLUMN "aiContentFormat" TEXT,
  ADD COLUMN "aiDiagram" JSONB;
