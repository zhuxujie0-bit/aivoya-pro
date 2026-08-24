-- Validate legacy email ownership before changing the schema.
-- PostgreSQL raises a clear exception without SQLite-only temporary triggers.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "Conversation" AS conversation
    WHERE conversation."channel" = 'email'
      AND NOT EXISTS (
        SELECT 1
        FROM "Message" AS message
        WHERE message."conversationId" = conversation."id"
          AND message."channelAccountId" IS NOT NULL
      )
  ) THEN
    RAISE EXCEPTION 'native WhatsApp migration aborted: legacy email conversation has no channel account';
  END IF;

  IF EXISTS (
    SELECT conversation."id"
    FROM "Conversation" AS conversation
    INNER JOIN "Message" AS message ON message."conversationId" = conversation."id"
    WHERE conversation."channel" = 'email'
      AND message."channelAccountId" IS NOT NULL
    GROUP BY conversation."id"
    HAVING COUNT(DISTINCT message."channelAccountId") > 1
  ) THEN
    RAISE EXCEPTION 'native WhatsApp migration aborted: ambiguous legacy conversation has messages from multiple channel accounts';
  END IF;
END
$$;

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN "channelAccountId" TEXT;
ALTER TABLE "Conversation" ADD COLUMN "ownerUserId" TEXT;

-- Legacy email messages already identify their sending/receiving account.
-- Copy the sole non-null account before replacing conversation uniqueness.
UPDATE "Conversation"
SET "channelAccountId" = (
    SELECT MIN("Message"."channelAccountId")
    FROM "Message"
    WHERE "Message"."conversationId" = "Conversation"."id"
      AND "Message"."channelAccountId" IS NOT NULL
)
WHERE "Conversation"."channel" = 'email'
  AND "Conversation"."channelAccountId" IS NULL;

-- DropIndex
DROP INDEX "Conversation_tenantId_channel_externalThreadId_key";

-- CreateTable
CREATE TABLE "WhatsAppAccount" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "ownerUserId" TEXT NOT NULL,
    "sessionKey" TEXT NOT NULL,
    "phoneNumber" TEXT,
    "displayName" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'disconnected',
    "engine" TEXT NOT NULL DEFAULT 'whatsapp-web.js',
    "credentialStorageKey" TEXT NOT NULL,
    "dailyLimit" INTEGER NOT NULL DEFAULT 30,
    "sentToday" INTEGER NOT NULL DEFAULT 0,
    "sentTodayDate" TEXT NOT NULL DEFAULT '',
    "lastConnectedAt" TIMESTAMP(3),
    "lastDisconnectedAt" TIMESTAMP(3),
    "lastActivityAt" TIMESTAMP(3),
    "lastError" TEXT,
    "workerId" TEXT,
    "workerHeartbeatAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

-- CreateTable
CREATE TABLE "WhatsAppJob" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "accountId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "leaseExpiresAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "lastError" TEXT,
    "completedAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

-- CreateTable
CREATE TABLE "WhatsAppEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "providerEventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "leaseExpiresAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "processedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "Conversation_tenantId_ownerUserId_status_lastMessageAt_idx"
ON "Conversation"("tenantId", "ownerUserId", "status", "lastMessageAt");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_channel_channelAccountId_lastMessageAt_idx"
ON "Conversation"("tenantId", "channel", "channelAccountId", "lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_tenantId_channel_channelAccountId_externalThreadId_key"
ON "Conversation"("tenantId", "channel", "channelAccountId", "externalThreadId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppAccount_sessionKey_key" ON "WhatsAppAccount"("sessionKey");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppAccount_credentialStorageKey_key" ON "WhatsAppAccount"("credentialStorageKey");

-- CreateIndex
CREATE INDEX "WhatsAppAccount_tenantId_ownerUserId_status_idx"
ON "WhatsAppAccount"("tenantId", "ownerUserId", "status");

-- CreateIndex
CREATE INDEX "WhatsAppAccount_status_workerHeartbeatAt_idx"
ON "WhatsAppAccount"("status", "workerHeartbeatAt");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppJob_accountId_idempotencyKey_key"
ON "WhatsAppJob"("accountId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "WhatsAppJob_status_availableAt_leaseExpiresAt_idx"
ON "WhatsAppJob"("status", "availableAt", "leaseExpiresAt");

-- CreateIndex
CREATE INDEX "WhatsAppJob_accountId_status_createdAt_idx"
ON "WhatsAppJob"("accountId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppEvent_accountId_providerEventId_key"
ON "WhatsAppEvent"("accountId", "providerEventId");

-- CreateIndex
CREATE INDEX "WhatsAppEvent_status_availableAt_leaseExpiresAt_idx"
ON "WhatsAppEvent"("status", "availableAt", "leaseExpiresAt");

-- CreateIndex
CREATE INDEX "WhatsAppEvent_accountId_status_createdAt_idx"
ON "WhatsAppEvent"("accountId", "status", "createdAt");
