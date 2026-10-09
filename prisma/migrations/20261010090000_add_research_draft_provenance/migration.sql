-- R5-4: draft provenance — where a section's AI text came from, and when a
-- model first wrote into it.
--
-- Hand-written, like the research migrations before it (no shadow database,
-- roadmap.md §12 risk 13). The two columns are from a schema-to-schema diff;
-- the trigger is SQL Prisma cannot express, so it is listed in
-- data-model.md §6 and verified by executing it:
-- test/research-draft-provenance-sql.test.ts (testing.md §7). If this history
-- is ever collapsed into a baseline, the trigger must be re-appended by hand.
--
-- No ALTER TYPE: nothing here adds an enum value, so the file is one
-- transaction with nothing to split (data-model.md §5).

-- AlterTable
-- aiContentMode: STRUCTURE (a scaffold) or DRAFT (prose) — what produced the
-- current aiContent, grounding-and-citations.md §7's "marked as". Null until
-- something has been generated.
-- aiPackSourceIds: the pack, in the order it was numbered, that the [Sn]
-- markers in aiContent resolve against. A brief keeps the same list in its
-- JSON as packSourceIds; aiContent is plain text, so it is a column here.
ALTER TABLE "ResearchSection" ADD COLUMN     "aiContentMode" "DraftAssistMode",
ADD COLUMN     "aiPackSourceIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- aiFirstUsedAt is owned by the database (grounding-and-citations.md §7).
--
-- Set the first time aiContent is non-empty, at the database's own clock; and
-- once set, never cleared and never moved. Enforced here rather than in the
-- code that writes drafts, so it holds for every write path — a student editing
-- or deleting the AI text, a regeneration, a mode change, and anything written
-- later that has not heard of this rule. Whatever a write sends for the column
-- is ignored:
--
--   already stamped           -> keep the stamp, whatever was sent
--   not stamped, AI text      -> stamp it now (a caller cannot backdate it)
--   not stamped, no AI text   -> leave it NULL (a caller cannot forge one)
--
-- The R6 AI-use appendix is built from this column, and an export that said a
-- section was written unassisted after a model drafted it would be the exact
-- dishonesty the two-column design exists to prevent.
CREATE FUNCTION "ResearchSection_ai_first_used"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."aiFirstUsedAt" IS NOT NULL THEN
    NEW."aiFirstUsedAt" := OLD."aiFirstUsedAt";
  ELSIF NEW."aiContent" <> '' THEN
    NEW."aiFirstUsedAt" := CURRENT_TIMESTAMP;
  ELSE
    NEW."aiFirstUsedAt" := NULL;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "ResearchSection_ai_first_used"
BEFORE INSERT OR UPDATE ON "ResearchSection"
FOR EACH ROW EXECUTE FUNCTION "ResearchSection_ai_first_used"();
