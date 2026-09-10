-- Attribute each channel account (SMTP email, LinkedIn) to the member who connected it, so admins
-- can see who connected what and non-admins can be scoped to their own. Additive + nullable —
-- existing rows keep a null owner (shown as “未分配 / Unassigned” in the roster).
ALTER TABLE "ChannelAccount" ADD COLUMN "ownerUserId" TEXT;
CREATE INDEX IF NOT EXISTS "ChannelAccount_tenantId_ownerUserId_idx" ON "ChannelAccount" ("tenantId", "ownerUserId");
