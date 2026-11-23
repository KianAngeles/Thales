CREATE TABLE "ScholarCacheEntry" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "cacheKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScholarCacheEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ScholarCacheEntry_kind_provider_cacheKey_key"
ON "ScholarCacheEntry"("kind", "provider", "cacheKey");

CREATE INDEX "ScholarCacheEntry_expiresAt_idx" ON "ScholarCacheEntry"("expiresAt");
