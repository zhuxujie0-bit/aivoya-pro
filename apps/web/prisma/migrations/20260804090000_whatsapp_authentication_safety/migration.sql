ALTER TABLE "WhatsAppAccount" ADD COLUMN "authAttemptStartedAt" DATETIME;
ALTER TABLE "WhatsAppAccount" ADD COLUMN "authAttemptExpiresAt" DATETIME;
ALTER TABLE "WhatsAppAccount" ADD COLUMN "reconnectAllowedAt" DATETIME;
ALTER TABLE "WhatsAppAccount" ADD COLUMN "consecutiveAuthFailures" INTEGER NOT NULL DEFAULT 0;
