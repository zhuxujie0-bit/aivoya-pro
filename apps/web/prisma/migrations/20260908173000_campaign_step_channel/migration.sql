-- Persist the transport channel on every sequence step. Existing rows inherit
-- their owning campaign's channel so historical drafts keep their authored
-- behavior; blank legacy campaign values fall back to the only executable
-- Campaign transport.
ALTER TABLE "CampaignStep" ADD COLUMN IF NOT EXISTS "channel" TEXT;

UPDATE "CampaignStep" AS step
SET "channel" = COALESCE(NULLIF(BTRIM(campaign."channel"), ''), 'email')
FROM "Campaign" AS campaign
WHERE step."campaignId" = campaign."id"
  AND (step."channel" IS NULL OR BTRIM(step."channel") = '');

UPDATE "CampaignStep"
SET "channel" = 'email'
WHERE "channel" IS NULL OR BTRIM("channel") = '';

ALTER TABLE "CampaignStep" ALTER COLUMN "channel" SET DEFAULT 'email';
ALTER TABLE "CampaignStep" ALTER COLUMN "channel" SET NOT NULL;
