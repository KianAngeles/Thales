-- R5-4: draft provenance — where a section's AI text came from, when a model
-- first wrote into it, and the strongest help it has ever had.
--
-- Hand-written, like the research migrations before it (no shadow database,
-- roadmap.md §12 risk 13). The three columns are from a schema-to-schema diff;
-- the trigger is SQL Prisma cannot express, so it is listed in
-- data-model.md §6 and verified by executing it:
-- test/research-draft-provenance-sql.test.ts (testing.md §7). If this history
-- is ever collapsed into a baseline, the trigger must be re-appended by hand.
--
-- No ALTER TYPE: nothing here adds an enum value, so the file is one
-- transaction with nothing to split (data-model.md §5).

-- AlterTable
-- aiContentMode: STRUCTURE (a scaffold) or DRAFT (prose) — what produced the
-- *current* aiContent, grounding-and-citations.md §7's "marked as". Null until
-- something has been generated. Written by server/section-draft.ts.
-- aiPackSourceIds: the pack, in the order it was numbered, that the [Sn]
-- markers in aiContent resolve against. A brief keeps the same list in its
-- JSON as packSourceIds; aiContent is plain text, so it is a column here.
-- aiStrongestMode: the high-water mark (D12) — the strongest mode that has
-- ever produced this section's AI text. Owned by the trigger below.
ALTER TABLE "ResearchSection" ADD COLUMN     "aiContentMode" "DraftAssistMode",
ADD COLUMN     "aiPackSourceIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "aiStrongestMode" "DraftAssistMode";

-- Two facts the R6 AI-use appendix is built from, owned by the database so
-- they hold for every write path — a student editing or deleting the AI text,
-- a regeneration, a mode change, and anything written later that has not heard
-- of these rules. Whatever a write sends for either column is ignored.
--
-- aiFirstUsedAt (grounding-and-citations.md §7): set the first time aiContent
-- is non-empty, at the database's own clock; once set, never cleared or moved.
--
--   already stamped           -> keep the stamp, whatever was sent
--   not stamped, AI text      -> stamp it now (a caller cannot backdate it)
--   not stamped, no AI text   -> leave it NULL (a caller cannot forge one)
--
-- aiStrongestMode (D12): the strongest assistance ever used, on the enum's own
-- order — COACH < STRUCTURE < DRAFT. Raised only by a generation: AI text
-- present, written by a mode. Never lowered, never cleared.
--
--   AI text present           -> GREATEST(what was recorded, the mode that wrote it)
--   no AI text                -> keep what was recorded
--
-- Kept apart from aiContentMode on purpose. A student who drafts a section and
-- then regenerates it as Structure has a scaffold in front of them and a draft
-- in their history — they may have copied it into their own text — and an
-- appendix reading the current mode would report "structural scaffolding" for
-- a section the model drafted. GREATEST ignores NULL, so a first generation
-- sets the mark and a cleared aiContentMode cannot lower it. Coach writes no
-- AI text, so it never reaches this column — the same absence D4 records for
-- aiFirstUsedAt.
--
-- An export that said a section was written unassisted, or only scaffolded,
-- after a model drafted it would be the exact dishonesty the two-column design
-- exists to prevent.
CREATE FUNCTION "ResearchSection_ai_provenance"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  recorded "DraftAssistMode" := CASE WHEN TG_OP = 'UPDATE' THEN OLD."aiStrongestMode" END;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."aiFirstUsedAt" IS NOT NULL THEN
    NEW."aiFirstUsedAt" := OLD."aiFirstUsedAt";
  ELSIF NEW."aiContent" <> '' THEN
    NEW."aiFirstUsedAt" := CURRENT_TIMESTAMP;
  ELSE
    NEW."aiFirstUsedAt" := NULL;
  END IF;

  IF NEW."aiContent" <> '' THEN
    NEW."aiStrongestMode" := GREATEST(recorded, NEW."aiContentMode");
  ELSE
    NEW."aiStrongestMode" := recorded;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "ResearchSection_ai_provenance"
BEFORE INSERT OR UPDATE ON "ResearchSection"
FOR EACH ROW EXECUTE FUNCTION "ResearchSection_ai_provenance"();
