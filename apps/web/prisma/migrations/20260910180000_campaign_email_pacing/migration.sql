ALTER TABLE "Campaign" ADD COLUMN "dailyLimit" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN "minDelayMinutes" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'Asia/Shanghai';
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_dailyLimit_positive" CHECK ("dailyLimit" BETWEEN 1 AND 10000),
ADD CONSTRAINT "Campaign_minDelayMinutes_positive" CHECK ("minDelayMinutes" BETWEEN 1 AND 1440);
CREATE INDEX "JobRun_tenantId_kind_lockedAt_idx" ON "JobRun"("tenantId", "kind", "lockedAt");
