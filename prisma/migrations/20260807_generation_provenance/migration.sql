-- The provider enum is no longer chat-specific: saved summaries, flashcard
-- sets, and quizzes record it too.
ALTER TYPE "ChatReplyProvider" RENAME TO "AiProvider";

-- AlterTable
ALTER TABLE "Summary"
  ADD COLUMN "provider" "AiProvider",
  ADD COLUMN "degradedGrounding" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "FlashcardSet"
  ADD COLUMN "provider" "AiProvider",
  ADD COLUMN "degradedGrounding" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "QuizSet"
  ADD COLUMN "provider" "AiProvider",
  ADD COLUMN "degradedGrounding" BOOLEAN NOT NULL DEFAULT false;
