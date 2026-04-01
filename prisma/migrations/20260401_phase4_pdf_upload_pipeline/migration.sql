CREATE TYPE "DocumentSourceType" AS ENUM ('MANUAL', 'PDF');

CREATE TYPE "DocumentIngestionStatus" AS ENUM ('READY', 'PENDING');

ALTER TABLE "Document"
ADD COLUMN "fileMimeType" TEXT,
ADD COLUMN "fileSizeBytes" INTEGER,
ADD COLUMN "ingestionStatus" "DocumentIngestionStatus" NOT NULL DEFAULT 'READY',
ADD COLUMN "originalFileName" TEXT,
ADD COLUMN "sourceType" "DocumentSourceType" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN "storageBucket" TEXT,
ADD COLUMN "storagePath" TEXT;
