-- R4: the outline — sections, their source assignments, and notes filed under them.
--
-- Hand-written, following the seven Research migrations before it: no
-- shadowDatabaseUrl is configured, so `prisma migrate dev` cannot generate a
-- migration and `prisma migrate diff --from-migrations` fails outright
-- (docs/research/roadmap.md §12, risk 13 — still open). The statements below
-- were produced by a schema-to-schema diff, which needs no database:
--
--   prisma migrate diff --from-schema <previous> --to-schema prisma/schema.prisma --script
--
-- **No ALTER TYPE in this file, and that is what keeps it one file.** R4 adds
-- no enum values: the outline is metered against UsageFeature.RESEARCH_WRITING,
-- which R1 added, and ResearchArtifactKind.OUTLINE was added by R3. Postgres
-- will not let a new enum value be used in the transaction that adds it
-- (data-model.md §5), and having nothing to add is why R4 sidesteps that
-- entirely.
--
-- **The draft columns are deliberately not here.** data-model.md §3 specifies
-- studentContent, aiContent, assistMode and aiFirstUsedAt on this table, and
-- §5 assigns them — with the DraftAssistMode enum — to **R5**. R4 plans the
-- paper and writes no prose, so shipping columns nothing writes would be
-- shipping R5's schema without R5's rules about how the two halves stay apart.

-- AlterTable
-- SetNull, not Cascade. Deleting a section must not destroy the student's own
-- writing: the note returns to the project-level list, which is exactly what
-- the delete confirmation promises them. The same reasoning as
-- ResearchSource.documentId, and the opposite of ChatSession.researchProjectId.
ALTER TABLE "ResearchNote" ADD COLUMN     "sectionId" TEXT;

-- CreateTable
-- "order" is contiguous from 0, enforced in the action layer rather than by a
-- CHECK (data-model.md §6): a gap is a UI bug, not a falsehood taught to a
-- student. The unique index below is the half that does need the database —
-- it is what makes createMany + skipDuplicates idempotent under a
-- double-submit, which is the only safe shape here because the transaction
-- pooler cannot hold a lock across a read-then-write (data-model.md §7).
CREATE TABLE "ResearchSection" (
    "id" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "brief" JSONB,
    "wordTarget" INTEGER,
    "generationCount" INTEGER NOT NULL DEFAULT 0,
    "briefEditedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "ResearchSection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- The implicit many-to-many behind `sources ResearchSection[] @relation("SectionSources")`.
-- An assignment carries no data of its own — no position, no rationale, no
-- timestamp — so a join *model* would be a table of two foreign keys and
-- nothing else, and every read would pay for a relation Prisma can traverse
-- on its own. Both sides cascade: an assignment is meaningless once either end
-- is gone, and unlike a citation it is a plan rather than a record.
CREATE TABLE "_SectionSources" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_SectionSources_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "ResearchSection_projectId_order_idx" ON "ResearchSection"("projectId", "order");

-- CreateIndex
CREATE INDEX "ResearchSection_userId_updatedAt_idx" ON "ResearchSection"("userId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ResearchSection_projectId_order_key" ON "ResearchSection"("projectId", "order");

-- CreateIndex
CREATE INDEX "_SectionSources_B_index" ON "_SectionSources"("B");

-- CreateIndex
CREATE INDEX "ResearchNote_sectionId_createdAt_idx" ON "ResearchNote"("sectionId", "createdAt");

-- AddForeignKey
ALTER TABLE "ResearchNote" ADD CONSTRAINT "ResearchNote_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "ResearchSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchSection" ADD CONSTRAINT "ResearchSection_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "ResearchProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
-- The denormalized owner, per roadmap.md §12 risk 9. Cascade for the reason
-- Document.user had to be changed to it: a user relation that does not cascade
-- blocks prisma.user.delete() outright, which is what the account delete runs.
ALTER TABLE "ResearchSection" ADD CONSTRAINT "ResearchSection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_SectionSources" ADD CONSTRAINT "_SectionSources_A_fkey" FOREIGN KEY ("A") REFERENCES "ResearchSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_SectionSources" ADD CONSTRAINT "_SectionSources_B_fkey" FOREIGN KEY ("B") REFERENCES "ResearchSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;
