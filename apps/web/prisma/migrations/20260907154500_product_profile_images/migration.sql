-- Product profile images are a Web-side projection. The canonical Product database is untouched.
CREATE TABLE IF NOT EXISTS "ProductProfileImage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "productId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'GENERATING',
    "prompt" TEXT NOT NULL,
    "objectKey" TEXT,
    "mimeType" TEXT,
    "byteSize" INTEGER,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductProfileImage_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "ProductProfileImage" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "ProductProfileImage" ADD COLUMN IF NOT EXISTS "tenantId" TEXT NOT NULL DEFAULT 'default';
ALTER TABLE "ProductProfileImage" ADD COLUMN IF NOT EXISTS "productId" TEXT;
ALTER TABLE "ProductProfileImage" ADD COLUMN IF NOT EXISTS "kind" TEXT;
ALTER TABLE "ProductProfileImage" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'GENERATING';
ALTER TABLE "ProductProfileImage" ADD COLUMN IF NOT EXISTS "prompt" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ProductProfileImage" ADD COLUMN IF NOT EXISTS "objectKey" TEXT;
ALTER TABLE "ProductProfileImage" ADD COLUMN IF NOT EXISTS "mimeType" TEXT;
ALTER TABLE "ProductProfileImage" ADD COLUMN IF NOT EXISTS "byteSize" INTEGER;
ALTER TABLE "ProductProfileImage" ADD COLUMN IF NOT EXISTS "errorCode" TEXT;
ALTER TABLE "ProductProfileImage" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "ProductProfileImage" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX IF NOT EXISTS "ProductProfileImage_id_key" ON "ProductProfileImage"("id");
CREATE UNIQUE INDEX IF NOT EXISTS "ProductProfileImage_tenantId_productId_kind_key"
  ON "ProductProfileImage"("tenantId", "productId", "kind");
CREATE INDEX IF NOT EXISTS "ProductProfileImage_tenantId_productId_status_idx"
  ON "ProductProfileImage"("tenantId", "productId", "status");
