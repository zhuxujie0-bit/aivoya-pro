ALTER TABLE "Campaign" ADD COLUMN "startedAt" TIMESTAMP(3);

-- Legacy running/paused campaigns predate explicit start. Anchor them at the
-- migration boundary so old pending jobs cannot catch up from createdAt.
UPDATE "Campaign"
SET "startedAt" = CURRENT_TIMESTAMP
WHERE "status" IN ('running', 'paused');

UPDATE "SendJob" AS job
SET "scheduledAt" = campaign."startedAt" + (step."dayOffset" * INTERVAL '1 day')
FROM "Campaign" AS campaign, "CampaignStep" AS step
WHERE job."campaignId" = campaign."id"
  AND job."stepId" = step."id"
  AND job."status" = 'pending'
  AND campaign."startedAt" IS NOT NULL;
