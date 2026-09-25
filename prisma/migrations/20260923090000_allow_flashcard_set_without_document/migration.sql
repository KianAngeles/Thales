-- Hand-written flashcard decks: a deck may now exist with no source document.
--
-- Until now a FlashcardSet could only be produced by AI from an uploaded
-- document, because `documentId` was NOT NULL. Card-level create/edit/delete
-- already existed inside a deck; the deck itself was the thing with no way in.
--
-- Purely widening. Every existing row already satisfies both columns, so there
-- is no backfill and nothing to rewrite — unlike the add-nullable / backfill /
-- SET NOT NULL trio in 20260817000000_collection_quiz_sets, which was adding
-- columns rather than relaxing them.

-- 1. The source document becomes optional.
--
--    The UNIQUE index on "documentId" is deliberately left in place. Postgres
--    btree unique indexes are NULLS DISTINCT by default, so this keeps the
--    one-deck-per-document rule for generated decks while allowing any number
--    of hand-written decks to leave it empty. Same shape as "QuizSet".
--
--    No CHECK constraint to match QuizSet_single_source_check: that one exists
--    because a quiz must have exactly one source. Here "no source at all" is
--    precisely the state being added, so there is nothing to enforce.
ALTER TABLE "FlashcardSet" ALTER COLUMN "documentId" DROP NOT NULL;

-- 2. The generating model becomes optional.
--
--    A hand-written deck was produced by no model. A "manual" sentinel would
--    have avoided this line, at the cost of reading as a model name everywhere
--    the column is displayed.
ALTER TABLE "FlashcardSet" ALTER COLUMN "model" DROP NOT NULL;
