CREATE TABLE "QuizSet" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "generationCount" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "documentId" TEXT NOT NULL,

  CONSTRAINT "QuizSet_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "QuizQuestion" (
  "id" TEXT NOT NULL,
  "prompt" TEXT NOT NULL,
  "choices" TEXT[],
  "correctChoice" INTEGER NOT NULL,
  "explanation" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "quizSetId" TEXT NOT NULL,

  CONSTRAINT "QuizQuestion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "QuizAttempt" (
  "id" TEXT NOT NULL,
  "correctAnswers" INTEGER NOT NULL,
  "totalQuestions" INTEGER NOT NULL,
  "answers" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "quizSetId" TEXT NOT NULL,

  CONSTRAINT "QuizAttempt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "QuizSet_documentId_key" ON "QuizSet"("documentId");
CREATE UNIQUE INDEX "QuizQuestion_quizSetId_position_key" ON "QuizQuestion"("quizSetId", "position");

ALTER TABLE "QuizSet"
ADD CONSTRAINT "QuizSet_documentId_fkey"
FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "QuizQuestion"
ADD CONSTRAINT "QuizQuestion_quizSetId_fkey"
FOREIGN KEY ("quizSetId") REFERENCES "QuizSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "QuizAttempt"
ADD CONSTRAINT "QuizAttempt_quizSetId_fkey"
FOREIGN KEY ("quizSetId") REFERENCES "QuizSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
