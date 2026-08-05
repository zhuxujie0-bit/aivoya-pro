-- Abort before changing the schema when a legacy email conversation cannot be
-- assigned to exactly one account. A temporary trigger gives SQLite a useful
-- diagnostic without requiring application code in the migration path.
CREATE TEMP TABLE "_NativeWhatsAppMigrationGuard" (
    "ambiguous" INTEGER NOT NULL
);

CREATE TEMP TRIGGER "_NativeWhatsAppMigrationGuard_abort"
BEFORE INSERT ON "_NativeWhatsAppMigrationGuard"
WHEN NEW."ambiguous" = 1
BEGIN
    SELECT RAISE(ABORT, 'native WhatsApp migration aborted: ambiguous legacy conversation has messages from multiple channel accounts');
END;

CREATE TEMP TRIGGER "_NativeWhatsAppMigrationGuard_abort_missing"
BEFORE INSERT ON "_NativeWhatsAppMigrationGuard"
WHEN NEW."ambiguous" = 0
BEGIN
    SELECT RAISE(ABORT, 'native WhatsApp migration aborted: legacy email conversation has no channel account');
END;

INSERT INTO "_NativeWhatsAppMigrationGuard" ("ambiguous")
SELECT 0
WHERE EXISTS (
    SELECT "Conversation"."id"
    FROM "Conversation"
    WHERE "Conversation"."channel" = 'email'
      AND NOT EXISTS (
          SELECT 1
          FROM "Message"
          WHERE "Message"."conversationId" = "Conversation"."id"
            AND "Message"."channelAccountId" IS NOT NULL
      )
);

INSERT INTO "_NativeWhatsAppMigrationGuard" ("ambiguous")
SELECT 1
WHERE EXISTS (
    SELECT "Conversation"."id"
    FROM "Conversation"
    INNER JOIN "Message" ON "Message"."conversationId" = "Conversation"."id"
    WHERE "Conversation"."channel" = 'email'
      AND "Message"."channelAccountId" IS NOT NULL
    GROUP BY "Conversation"."id"
    HAVING COUNT(DISTINCT "Message"."channelAccountId") > 1
);

DROP TRIGGER "_NativeWhatsAppMigrationGuard_abort_missing";
DROP TRIGGER "_NativeWhatsAppMigrationGuard_abort";
DROP TABLE "_NativeWhatsAppMigrationGuard";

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
    "lastConnectedAt" DATETIME,
    "lastDisconnectedAt" DATETIME,
    "lastActivityAt" DATETIME,
    "lastError" TEXT,
    "workerId" TEXT,
    "workerHeartbeatAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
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
    "availableAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" DATETIME,
    "leaseExpiresAt" DATETIME,
    "lockedBy" TEXT,
    "lastError" TEXT,
    "completedAt" DATETIME,
    "failedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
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
    "availableAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" DATETIME,
    "leaseExpiresAt" DATETIME,
    "lockedBy" TEXT,
    "processedAt" DATETIME,
    "lastError" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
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
