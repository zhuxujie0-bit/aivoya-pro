-- Stamp each Campaign with its creator (canonical User.id from the apps/api auth DB).
-- Members only see campaigns they created; NULL (all pre-RBAC rows) stays admin-only.
-- Nullable + additive; no data migration required.
ALTER TABLE "Campaign" ADD COLUMN "createdByUserId" TEXT;
CREATE INDEX "Campaign_tenantId_createdByUserId_idx" ON "Campaign"("tenantId", "createdByUserId");
