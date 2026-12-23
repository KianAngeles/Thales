-- CreateTable
CREATE TABLE "InvitedEmail" (
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvitedEmail_pkey" PRIMARY KEY ("email")
);

-- No policies on purpose: the public API roles see no rows, and Prisma
-- connects as the table's owner, which row level security does not apply to.
ALTER TABLE "InvitedEmail" ENABLE ROW LEVEL SECURITY;
