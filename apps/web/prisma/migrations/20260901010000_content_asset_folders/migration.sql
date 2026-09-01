-- Persist custom content-asset folders (the "small category" dimension the product side
-- asked for, on top of the existing productId "big category" archiving). Folders must be
-- able to exist independently of assets — a user creates an empty folder and it survives
-- a refresh — so this is its own table, not a view derived from distinct productId values.
-- Deleting a folder must NOT delete its assets: they fall back to "未分类" (folderId → NULL),
-- so the FK below is ON DELETE SET NULL (mirrors QuoteTask.ownerMemberId → WorkspaceMember).
CREATE TABLE "ContentAssetFolder" (
    "id"        TEXT NOT NULL,
    "tenantId"  TEXT NOT NULL DEFAULT 'default',
    "name"      TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentAssetFolder_pkey" PRIMARY KEY ("id")
);

-- Same-tenant folder names must be unique (server rejects duplicate creates with 409).
CREATE UNIQUE INDEX "ContentAssetFolder_tenantId_name_key" ON "ContentAssetFolder"("tenantId", "name");
CREATE INDEX "ContentAssetFolder_tenantId_idx" ON "ContentAssetFolder"("tenantId");

ALTER TABLE "ContentAsset" ADD COLUMN "folderId" TEXT;
CREATE INDEX "ContentAsset_tenantId_folderId_idx" ON "ContentAsset"("tenantId", "folderId");
ALTER TABLE "ContentAsset" ADD CONSTRAINT "ContentAsset_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "ContentAssetFolder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
