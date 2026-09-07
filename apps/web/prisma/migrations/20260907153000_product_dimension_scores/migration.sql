-- Web-side materialized product profile. The canonical Product and Knowledge tables
-- intentionally remain in their separate database; productId is an external identity.
-- Every statement is safe to replay because production may already contain part of
-- this additive structure.
CREATE TABLE IF NOT EXISTS "ProductKnowledgeScoreProfile" (
    "id" TEXT NOT NULL CONSTRAINT "ProductKnowledgeScoreProfile_pkey" PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "sourceFingerprint" TEXT NOT NULL,
    "facts" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "materialCount" INTEGER NOT NULL DEFAULT 0,
    "parsedMaterialCount" INTEGER NOT NULL DEFAULT 0,
    "calculatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE "ProductKnowledgeScoreProfile" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "ProductKnowledgeScoreProfile" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "ProductKnowledgeScoreProfile" ADD COLUMN IF NOT EXISTS "productId" TEXT;
ALTER TABLE "ProductKnowledgeScoreProfile" ADD COLUMN IF NOT EXISTS "sourceFingerprint" TEXT;
ALTER TABLE "ProductKnowledgeScoreProfile" ADD COLUMN IF NOT EXISTS "facts" JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE "ProductKnowledgeScoreProfile" ADD COLUMN IF NOT EXISTS "materialCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ProductKnowledgeScoreProfile" ADD COLUMN IF NOT EXISTS "parsedMaterialCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ProductKnowledgeScoreProfile" ADD COLUMN IF NOT EXISTS "calculatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "ProductKnowledgeScoreProfile" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "ProductKnowledgeScoreProfile" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX IF NOT EXISTS "ProductKnowledgeScoreProfile_id_key"
  ON "ProductKnowledgeScoreProfile"("id");
CREATE UNIQUE INDEX IF NOT EXISTS "ProductKnowledgeScoreProfile_tenantId_productId_key"
  ON "ProductKnowledgeScoreProfile"("tenantId", "productId");
CREATE INDEX IF NOT EXISTS "ProductKnowledgeScoreProfile_tenantId_updatedAt_idx"
  ON "ProductKnowledgeScoreProfile"("tenantId", "updatedAt");

CREATE TABLE IF NOT EXISTS "ProductDimensionScore" (
    "id" TEXT NOT NULL CONSTRAINT "ProductDimensionScore_pkey" PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "dimension" TEXT NOT NULL,
    "score" INTEGER NOT NULL DEFAULT 0,
    "hasData" BOOLEAN NOT NULL DEFAULT false,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "substantiveItemCount" INTEGER NOT NULL DEFAULT 0,
    "evidenceBackedItemCount" INTEGER NOT NULL DEFAULT 0,
    "preciseEvidenceItemCount" INTEGER NOT NULL DEFAULT 0,
    "sourceFileCount" INTEGER NOT NULL DEFAULT 0,
    "averageContentLength" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL DEFAULT '',
    "sourceFingerprint" TEXT NOT NULL,
    "algorithmVersion" TEXT NOT NULL,
    "calculatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "tenantId" TEXT;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "productId" TEXT;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "dimension" TEXT;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "score" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "hasData" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "itemCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "substantiveItemCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "evidenceBackedItemCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "preciseEvidenceItemCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "sourceFileCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "averageContentLength" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "reason" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "sourceFingerprint" TEXT;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "algorithmVersion" TEXT;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "calculatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "ProductDimensionScore" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX IF NOT EXISTS "ProductDimensionScore_id_key"
  ON "ProductDimensionScore"("id");
CREATE UNIQUE INDEX IF NOT EXISTS "ProductDimensionScore_tenantId_productId_dimension_key"
  ON "ProductDimensionScore"("tenantId", "productId", "dimension");
CREATE INDEX IF NOT EXISTS "ProductDimensionScore_tenantId_productId_idx"
  ON "ProductDimensionScore"("tenantId", "productId");
