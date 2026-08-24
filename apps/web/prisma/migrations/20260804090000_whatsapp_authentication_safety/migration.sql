ALTER TABLE "WhatsAppAccount" ADD COLUMN "authAttemptStartedAt" TIMESTAMP(3);
ALTER TABLE "WhatsAppAccount" ADD COLUMN "authAttemptExpiresAt" TIMESTAMP(3);
ALTER TABLE "WhatsAppAccount" ADD COLUMN "reconnectAllowedAt" TIMESTAMP(3);
ALTER TABLE "WhatsAppAccount" ADD COLUMN "consecutiveAuthFailures" INTEGER NOT NULL DEFAULT 0;
