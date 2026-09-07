-- CreateTable
CREATE TABLE "ImportYetiCompanyProfile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "profileDataJson" JSONB NOT NULL,
    "schemaVersion" TEXT NOT NULL,
    "requestId" TEXT,
    "requestCost" DOUBLE PRECISION,
    "executionTime" TEXT,
    "lastRefreshIdempotencyKey" TEXT,
    "fetchedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportYetiCompanyProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ImportYetiCompanyProfile_tenantId_fetchedAt_idx" ON "ImportYetiCompanyProfile"("tenantId", "fetchedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ImportYetiCompanyProfile_tenantId_slug_key" ON "ImportYetiCompanyProfile"("tenantId", "slug");
