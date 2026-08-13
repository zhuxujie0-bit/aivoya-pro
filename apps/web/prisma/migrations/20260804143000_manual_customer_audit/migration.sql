ALTER TABLE "Lead" ADD COLUMN "createdByUserId" TEXT;
CREATE INDEX "Lead_tenantId_createdByUserId_idx"
ON "Lead"("tenantId", "createdByUserId");
