-- Hand-editing of generated study output.
--
-- Until now the only way to correct a bad flashcard or a wrong quiz answer key
-- was to regenerate the whole set, which deletes every card (and with it the
-- SM-2 schedule) or clears every saved attempt. These columns record that a
-- human has since checked the row, which is what lets the UI stop calling a
-- fallback-written answer key "unverified" once every question has been read.
--
-- Nullable with no default on purpose: NULL means "still exactly as the model
-- wrote it", and backfilling a timestamp would claim a review that never
-- happened.
ALTER TABLE "Summary" ADD COLUMN "editedAt" TIMESTAMP(3);
ALTER TABLE "Flashcard" ADD COLUMN "editedAt" TIMESTAMP(3);
ALTER TABLE "QuizQuestion" ADD COLUMN "editedAt" TIMESTAMP(3);
