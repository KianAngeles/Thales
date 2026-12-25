-- An upload's address can still work after its student's account is deleted, so
-- the row stays, without its owner, until the clean-up of old uploads.
ALTER TABLE "PendingUpload" DROP CONSTRAINT "PendingUpload_userId_fkey";
ALTER TABLE "PendingUpload" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "PendingUpload" ADD CONSTRAINT "PendingUpload_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
