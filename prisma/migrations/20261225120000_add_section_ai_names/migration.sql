ALTER TABLE "ResearchSection"
  ADD COLUMN "aiProvider" "AiProvider",
  ADD COLUMN "aiWasBackup" BOOLEAN,
  ADD COLUMN "briefProvider" "AiProvider",
  ADD COLUMN "briefWasBackup" BOOLEAN;
ALTER TABLE "ResearchArtifact" ADD COLUMN "wasBackup" BOOLEAN;
