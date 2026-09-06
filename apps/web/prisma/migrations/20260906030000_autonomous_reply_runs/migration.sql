CREATE TABLE "AutonomousReplyRun" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "conversationId" TEXT NOT NULL,
    "messageUid" TEXT NOT NULL,
    "leadId" TEXT,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "inboundVerdict" TEXT,
    "inboundReason" TEXT,
    "sendPreflightOk" BOOLEAN,
    "sendPreflightReason" TEXT,
    "draftVerdict" TEXT,
    "draftReason" TEXT,
    "attachmentDecision" TEXT,
    "attachmentReasons" JSONB,
    "draftBody" TEXT,
    "draftLanguage" TEXT,
    "draftChars" INTEGER,
    "draftMs" INTEGER,
    "totalMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutonomousReplyRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AutonomousReplyRun_tenantId_conversationId_createdAt_idx"
  ON "AutonomousReplyRun"("tenantId", "conversationId", "createdAt");
CREATE INDEX "AutonomousReplyRun_tenantId_createdAt_idx"
  ON "AutonomousReplyRun"("tenantId", "createdAt");
