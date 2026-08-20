-- Quizzes started from Chat with Thales.
--
-- A chat reply that generated a quiz has to keep offering "Start quiz" after
-- the conversation is reloaded, so the reference lives on the message rather
-- than in client state that a refresh throws away.
--
-- ON DELETE SET NULL rather than CASCADE: deleting a quiz (or the document
-- behind it) must not delete the reply that announced it. The reply's text
-- stays, and the action simply stops rendering.
ALTER TABLE "ChatMessage" ADD COLUMN "quizSetId" TEXT;

ALTER TABLE "ChatMessage"
  ADD CONSTRAINT "ChatMessage_quizSetId_fkey"
  FOREIGN KEY ("quizSetId") REFERENCES "QuizSet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Postgres does not index a foreign key for you, and this one is walked by
-- the SET NULL above every time a quiz is regenerated or a document deleted.
CREATE INDEX "ChatMessage_quizSetId_idx" ON "ChatMessage"("quizSetId");
