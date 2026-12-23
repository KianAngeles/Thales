-- The September lock-down turned on row level security for the tables that
-- existed then. These came later. Nothing was open: the public API roles have
-- no permission on any of them. This closes them even if one is ever granted.
--
-- No policies on purpose: with none, those roles see no rows. Prisma connects
-- as the tables' owner, which row level security does not apply to.
ALTER TABLE "ChatReplyFlag" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ResearchArtifact" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ResearchNote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ResearchSection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ResearchSource" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ScholarCacheEntry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "_SectionSources" ENABLE ROW LEVEL SECURITY;
