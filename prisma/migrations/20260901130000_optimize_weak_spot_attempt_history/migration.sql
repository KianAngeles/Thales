DROP INDEX IF EXISTS "QuizAttempt_quizSetId_createdAt_idx";

CREATE INDEX "QuizAttempt_quizSetId_createdAt_id_idx"
ON "QuizAttempt"("quizSetId", "createdAt" DESC, "id" DESC);
