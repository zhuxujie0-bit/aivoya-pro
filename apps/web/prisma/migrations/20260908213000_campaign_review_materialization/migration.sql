ALTER TABLE "Campaign"
  ADD COLUMN "reviewMaterializationStatus" TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN "reviewMaterializationError" TEXT,
  ADD COLUMN "reviewMaterializationAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "reviewMaterializationUpdatedAt" TIMESTAMP(3);

UPDATE "Campaign" AS campaign
SET "reviewMaterializationStatus" = 'ready',
    "reviewMaterializationUpdatedAt" = campaign."updatedAt"
WHERE (
  SELECT COUNT(DISTINCT conversation."leadId")
  FROM "Conversation" AS conversation
  JOIN "Message" AS message ON message."conversationId" = conversation."id"
  WHERE conversation."campaignId" = campaign."id"
    AND conversation."tenantId" = campaign."tenantId"
    AND message."tenantId" = campaign."tenantId"
    AND message."direction" = 'outgoing'
) >= (
  SELECT COUNT(*)
  FROM "CampaignAudience" AS audience
  WHERE audience."campaignId" = campaign."id"
    AND audience."tenantId" = campaign."tenantId"
)
AND EXISTS (
  SELECT 1 FROM "CampaignAudience" AS audience
  WHERE audience."campaignId" = campaign."id"
    AND audience."tenantId" = campaign."tenantId"
);
