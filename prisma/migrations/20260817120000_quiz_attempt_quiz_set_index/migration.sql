-- QuizAttempt.quizSetId is a foreign key that never had an index. Postgres
-- does not create one automatically, so every read of a quiz's attempts, the
-- dashboard's latest-score lookup, and the cascade delete that runs on every
-- quiz regeneration were all sequential scans.
--
-- Not CONCURRENTLY: Prisma wraps each migration in a transaction, and
-- CREATE INDEX CONCURRENTLY cannot run inside one.
CREATE INDEX "QuizAttempt_quizSetId_createdAt_idx"
  ON "QuizAttempt"("quizSetId", "createdAt");
