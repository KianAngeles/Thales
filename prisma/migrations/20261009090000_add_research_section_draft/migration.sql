-- R5: the draft — a section's two halves, the assist mode it was written in,
-- and the preference that gates which modes are offered.
--
-- Hand-written, following the eight Research migrations before it: no
-- shadowDatabaseUrl is configured, so `prisma migrate dev` cannot generate a
-- migration and `prisma migrate diff --from-migrations` fails outright
-- (docs/research/roadmap.md §12, risk 13 — still open). The statements below
-- were produced by a schema-to-schema diff, which needs no database:
--
--   prisma migrate diff --from-schema <previous> --to-schema prisma/schema.prisma --script
--
-- **One ALTER TYPE, and it is safe in one file because nothing here uses the
-- value it adds.** Postgres will not let a new enum value be used in the
-- transaction that adds it (data-model.md §5). RESEARCH_SECTION_DRAFTED is
-- only added here; R5-13 is what records it. DraftAssistMode is different: it
-- is a new type created in this file, and a type created in a transaction may
-- be used in that transaction, which is what lets assistMode default to COACH
-- below.
--
-- Every column is additive and defaulted, because sections and preference rows
-- already exist when this runs. Verified by executing it against rows that
-- predate it: test/research-draft-sql.test.ts (testing.md §7).

-- CreateEnum
CREATE TYPE "DraftAssistMode" AS ENUM ('COACH', 'STRUCTURE', 'DRAFT');

-- AlterEnum
-- Same D6 narrowing as RESEARCH_SOURCE_READ and RESEARCH_SYNTHESIS_SAVED:
-- counts toward the streak under "any", never under "review".
ALTER TYPE "ProgressEventType" ADD VALUE 'RESEARCH_SECTION_DRAFTED';

-- AlterTable
-- "assisted" is decision D4 (roadmap.md §11): Coach and Structure always
-- offered, Draft offered but opted into per section. Every existing student
-- gets exactly that; any other default would change what they are offered
-- without their choosing it.
ALTER TABLE "UserPreference" ADD COLUMN     "researchDraftMode" TEXT NOT NULL DEFAULT 'assisted';

-- AlterTable
-- studentContent and aiContent are two columns and are never merged in the
-- database — that separation is what makes the export's provenance claim true
-- (grounding-and-citations.md §5). An existing section was written by nobody,
-- so it gets two empty halves, COACH, and no aiFirstUsedAt: defaulting either
-- of the last two to anything else would have the R6 AI-use appendix report
-- AI involvement that never happened.
ALTER TABLE "ResearchSection" ADD COLUMN     "aiContent" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "aiFirstUsedAt" TIMESTAMP(3),
ADD COLUMN     "assistMode" "DraftAssistMode" NOT NULL DEFAULT 'COACH',
ADD COLUMN     "studentContent" TEXT NOT NULL DEFAULT '';
