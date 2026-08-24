ALTER TABLE "Conversation" ADD COLUMN "intent" TEXT NOT NULL DEFAULT '一般沟通';
ALTER TABLE "Conversation" ADD COLUMN "language" TEXT NOT NULL DEFAULT '未知';
ALTER TABLE "Conversation" ADD COLUMN "preview" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Conversation" ADD COLUMN "aiDraft" JSONB;
ALTER TABLE "Conversation" ADD COLUMN "aiNote" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Conversation" ADD COLUMN "classificationConfidence" REAL NOT NULL DEFAULT 0;

ALTER TABLE "Message" ADD COLUMN "mailboxName" TEXT;
ALTER TABLE "Message" ADD COLUMN "uidValidity" TEXT;
ALTER TABLE "Message" ADD COLUMN "mailboxUid" TEXT;
ALTER TABLE "Message" ADD COLUMN "rfcMessageId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Message" ADD COLUMN "inReplyTo" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Message" ADD COLUMN "references" JSONB;
ALTER TABLE "Message" ADD COLUMN "receivedAt" TIMESTAMP(3);

CREATE TABLE "EmailSyncState" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "channelAccountId" TEXT NOT NULL,
    "mailboxName" TEXT NOT NULL DEFAULT 'INBOX',
    "uidValidity" TEXT NOT NULL DEFAULT '',
    "highestUid" TEXT NOT NULL DEFAULT '0',
    "retryUids" JSONB NOT NULL,
    "lastSuccessAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE UNIQUE INDEX "Message_channelAccountId_mailboxName_uidValidity_mailboxUid_key"
ON "Message"("channelAccountId", "mailboxName", "uidValidity", "mailboxUid");

CREATE INDEX "Message_tenantId_channelAccountId_rfcMessageId_idx"
ON "Message"("tenantId", "channelAccountId", "rfcMessageId");

CREATE UNIQUE INDEX "EmailSyncState_channelAccountId_mailboxName_key"
ON "EmailSyncState"("channelAccountId", "mailboxName");

CREATE INDEX "EmailSyncState_tenantId_channelAccountId_idx"
ON "EmailSyncState"("tenantId", "channelAccountId");
