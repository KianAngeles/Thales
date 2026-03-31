ALTER TABLE "User"
ADD COLUMN "onboardingCompleted" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "onboardingCompletedAt" TIMESTAMP(3);
