CREATE TABLE "MarketBriefArtifact" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "productProfileVersion" TEXT NOT NULL,
  "productProfileFingerprint" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "canonicalJson" JSONB NOT NULL,
  "evidenceRefs" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "MarketBriefArtifact_tenantId_productId_version_key" ON "MarketBriefArtifact"("tenantId", "productId", "version");
CREATE INDEX "MarketBriefArtifact_tenantId_productId_version_idx" ON "MarketBriefArtifact"("tenantId", "productId", "version");

CREATE TABLE "BuyerSearchStrategyArtifact" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "productProfileVersion" TEXT NOT NULL,
  "productProfileFingerprint" TEXT NOT NULL,
  "marketBriefVersion" TEXT NOT NULL,
  "marketBriefFingerprint" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "canonicalJson" JSONB NOT NULL,
  "evidenceRefs" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "BuyerSearchStrategyArtifact_tenantId_productId_version_key" ON "BuyerSearchStrategyArtifact"("tenantId", "productId", "version");
CREATE INDEX "BuyerSearchStrategyArtifact_tenantId_productId_version_idx" ON "BuyerSearchStrategyArtifact"("tenantId", "productId", "version");

CREATE TABLE "DiscoveryStrategyBinding" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "discoveryRunId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "productProfileVersion" TEXT NOT NULL,
  "productProfileFingerprint" TEXT NOT NULL,
  "marketBriefVersion" TEXT NOT NULL,
  "marketBriefFingerprint" TEXT NOT NULL,
  "strategyVersion" TEXT NOT NULL,
  "strategyFingerprint" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "DiscoveryStrategyBinding_tenantId_discoveryRunId_key" ON "DiscoveryStrategyBinding"("tenantId", "discoveryRunId");
CREATE INDEX "DiscoveryStrategyBinding_tenantId_productId_createdAt_idx" ON "DiscoveryStrategyBinding"("tenantId", "productId", "createdAt");
