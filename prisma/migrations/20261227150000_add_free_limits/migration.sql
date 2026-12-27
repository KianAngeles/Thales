-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "pageCount" INTEGER;

-- CreateTable
CREATE TABLE "GeminiDay" (
    "day" TEXT NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "GeminiDay_pkey" PRIMARY KEY ("day")
);

-- CreateTable
CREATE TABLE "GeminiDayStudent" (
    "day" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "GeminiDayStudent_pkey" PRIMARY KEY ("day","userId")
);

-- CreateIndex
CREATE INDEX "GeminiDayStudent_userId_idx" ON "GeminiDayStudent"("userId");

-- AddForeignKey
ALTER TABLE "GeminiDayStudent" ADD CONSTRAINT "GeminiDayStudent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- No policies on purpose: the public API roles see no rows, and Prisma
-- connects as the tables' owner, which row level security does not apply to.
ALTER TABLE "GeminiDay" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GeminiDayStudent" ENABLE ROW LEVEL SECURITY;
