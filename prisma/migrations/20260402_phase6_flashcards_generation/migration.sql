CREATE TABLE "FlashcardSet" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "generationCount" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "documentId" TEXT NOT NULL,

  CONSTRAINT "FlashcardSet_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Flashcard" (
  "id" TEXT NOT NULL,
  "prompt" TEXT NOT NULL,
  "answer" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "flashcardSetId" TEXT NOT NULL,

  CONSTRAINT "Flashcard_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FlashcardSet_documentId_key" ON "FlashcardSet"("documentId");
CREATE UNIQUE INDEX "Flashcard_flashcardSetId_position_key" ON "Flashcard"("flashcardSetId", "position");

ALTER TABLE "FlashcardSet"
ADD CONSTRAINT "FlashcardSet_documentId_fkey"
FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Flashcard"
ADD CONSTRAINT "Flashcard_flashcardSetId_fkey"
FOREIGN KEY ("flashcardSetId") REFERENCES "FlashcardSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
