
ALTER TABLE "Company" ADD COLUMN "verificationStatus" TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE "Company" ADD COLUMN "verificationSource" TEXT;
ALTER TABLE "Company" ADD COLUMN "verificationCheckedAt" TIMESTAMP(3);

ALTER TABLE "Contact" ADD COLUMN "verificationSource" TEXT;
ALTER TABLE "Contact" ADD COLUMN "verificationCheckedAt" TIMESTAMP(3);
ALTER TABLE "Contact" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "ChannelAccount_tenantId_id_key" ON "ChannelAccount"("tenantId", "id");
CREATE UNIQUE INDEX "Lead_tenantId_id_key" ON "Lead"("tenantId", "id");

CREATE TABLE "EmailIngest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "channelAccountId" TEXT NOT NULL,
    "mailboxName" TEXT NOT NULL DEFAULT 'INBOX',
    "uidValidity" TEXT NOT NULL,
    "mailboxUid" TEXT NOT NULL,
    "senderAddress" TEXT NOT NULL DEFAULT '',
    "senderName" TEXT NOT NULL DEFAULT '',
    "subject" TEXT NOT NULL DEFAULT '',
    "receivedAt" TIMESTAMP(3),
    "retentionExpiresAt" TIMESTAMP(3) NOT NULL,
    "sourceState" TEXT NOT NULL DEFAULT 'available',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EmailIngest_tenantId_channelAccountId_fkey" FOREIGN KEY ("tenantId", "channelAccountId") REFERENCES "ChannelAccount" ("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "EmailClassificationDecision" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "emailIngestId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "confidence" REAL NOT NULL,
    "route" TEXT NOT NULL DEFAULT 'uncertain',
    "reasonCodes" JSONB NOT NULL,
    "evidenceReferences" JSONB NOT NULL,
    "ruleVersion" TEXT NOT NULL DEFAULT '',
    "classifierVersion" TEXT NOT NULL DEFAULT '',
    "modelVersion" TEXT NOT NULL DEFAULT '',
    "language" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EmailClassificationDecision_tenantId_emailIngestId_fkey" FOREIGN KEY ("tenantId", "emailIngestId") REFERENCES "EmailIngest" ("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "EmailClassificationOverride" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "emailIngestId" TEXT NOT NULL,
    "decisionId" TEXT,
    "category" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "actorMemberId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EmailClassificationOverride_emailIngestId_fkey" FOREIGN KEY ("emailIngestId") REFERENCES "EmailIngest" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "EmailClassificationOverride_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "EmailClassificationDecision" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "CompanyDomain" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "companyId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "normalizedDomain" TEXT NOT NULL,
    "verificationStatus" TEXT NOT NULL DEFAULT 'unknown',
    "verificationSource" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CompanyDomain_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "LeadSemanticAnalysis" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT NOT NULL,
    "trigger" TEXT NOT NULL DEFAULT 'inbound_email',
    "signals" JSONB NOT NULL,
    "evidenceReferences" JSONB NOT NULL,
    "warnings" JSONB NOT NULL,
    "modelVersion" TEXT NOT NULL DEFAULT '',
    "promptVersion" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeadSemanticAnalysis_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "LeadScoreSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT NOT NULL,
    "credibilityScore" REAL,
    "maturityScore" REAL,
    "priorityScore" REAL,
    "conversionProbability" REAL,
    "conversionState" TEXT NOT NULL DEFAULT 'uncalibrated',
    "ruleVersion" TEXT NOT NULL DEFAULT '',
    "modelVersion" TEXT NOT NULL DEFAULT '',
    "promptVersion" TEXT NOT NULL DEFAULT '',
    "trigger" TEXT NOT NULL DEFAULT 'inbound_email',
    "evidenceReferences" JSONB NOT NULL,
    "reasons" JSONB NOT NULL,
    "warnings" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeadScoreSnapshot_tenantId_leadId_fkey" FOREIGN KEY ("tenantId", "leadId") REFERENCES "Lead" ("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "LeadScoreJob" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "trigger" TEXT NOT NULL DEFAULT 'inbound_email',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "scheduledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LeadScoreJob_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "WorkspaceMember" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "email" TEXT NOT NULL,
    "displayName" TEXT NOT NULL DEFAULT '',
    "role" TEXT NOT NULL DEFAULT 'member',
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "AssignmentHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT NOT NULL,
    "assigneeMemberId" TEXT NOT NULL,
    "previousOwnerMemberId" TEXT,
    "reason" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AssignmentHistory_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AssignmentHistory_assigneeMemberId_fkey" FOREIGN KEY ("assigneeMemberId") REFERENCES "WorkspaceMember" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "QuoteTask" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT NOT NULL,
    "ownerMemberId" TEXT,
    "sourceConversationId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "dueAt" TIMESTAMP(3),
    "requestedProducts" JSONB NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "QuoteTask_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "QuoteTask_ownerMemberId_fkey" FOREIGN KEY ("ownerMemberId") REFERENCES "WorkspaceMember" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "EmailIngest_tenantId_id_key" ON "EmailIngest"("tenantId", "id");
CREATE UNIQUE INDEX "EmailClassificationDecision_tenantId_id_key" ON "EmailClassificationDecision"("tenantId", "id");
CREATE UNIQUE INDEX "LeadScoreSnapshot_tenantId_id_key" ON "LeadScoreSnapshot"("tenantId", "id");
CREATE UNIQUE INDEX "LeadScoreSnapshot_tenantId_leadId_id_key" ON "LeadScoreSnapshot"("tenantId", "leadId", "id");
CREATE UNIQUE INDEX "WorkspaceMember_tenantId_id_key" ON "WorkspaceMember"("tenantId", "id");

CREATE TABLE "new_Lead" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "dedupKey" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "contactId" TEXT,
    "stage" TEXT NOT NULL DEFAULT 'new',
    "sourceIds" JSONB NOT NULL,
    "evidenceIds" JSONB NOT NULL,
    "scores" JSONB NOT NULL,
    "verificationStatus" TEXT NOT NULL DEFAULT 'unknown',
    "ownerMemberId" TEXT,
    "currentScoreSnapshotId" TEXT,
    "currentCredibilityScore" REAL,
    "currentMaturityScore" REAL,
    "currentPriorityScore" REAL,
    "conversionProbability" REAL,
    "conversionState" TEXT NOT NULL DEFAULT 'uncalibrated',
    "scoreUpdatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Lead_tenantId_ownerMemberId_fkey" FOREIGN KEY ("tenantId", "ownerMemberId") REFERENCES "WorkspaceMember" ("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Lead_tenantId_id_currentScoreSnapshotId_fkey" FOREIGN KEY ("tenantId", "id", "currentScoreSnapshotId") REFERENCES "LeadScoreSnapshot" ("tenantId", "leadId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Lead" (
    "id", "tenantId", "dedupKey", "companyId", "contactId", "stage", "sourceIds", "evidenceIds", "scores", "verificationStatus", "createdAt", "updatedAt"
)
SELECT
    "id", "tenantId", "dedupKey", "companyId", "contactId", "stage", "sourceIds", "evidenceIds", "scores", "verificationStatus", "createdAt", "updatedAt"
FROM "Lead";
DROP TABLE "Lead";
ALTER TABLE "new_Lead" RENAME TO "Lead";

CREATE UNIQUE INDEX "Lead_tenantId_dedupKey_key" ON "Lead"("tenantId", "dedupKey");
CREATE UNIQUE INDEX "Lead_tenantId_id_key" ON "Lead"("tenantId", "id");
CREATE INDEX "Lead_tenantId_stage_idx" ON "Lead"("tenantId", "stage");
CREATE INDEX "Lead_tenantId_ownerMemberId_idx" ON "Lead"("tenantId", "ownerMemberId");

CREATE TABLE "new_Conversation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT,
    "campaignId" TEXT,
    "channel" TEXT NOT NULL,
    "channelAccountId" TEXT,
    "ownerUserId" TEXT,
    "externalThreadId" TEXT NOT NULL DEFAULT '',
    "customerName" TEXT NOT NULL DEFAULT '',
    "customerCompany" TEXT NOT NULL DEFAULT '',
    "customerHandle" TEXT NOT NULL DEFAULT '',
    "subject" TEXT NOT NULL DEFAULT '',
    "intent" TEXT NOT NULL DEFAULT '一般沟通',
    "language" TEXT NOT NULL DEFAULT '未知',
    "preview" TEXT NOT NULL DEFAULT '',
    "aiDraft" JSONB,
    "aiNote" TEXT NOT NULL DEFAULT '',
    "classificationConfidence" REAL NOT NULL DEFAULT 0,
    "salesCategory" TEXT,
    "salesCategoryConfidence" REAL,
    "classificationDecisionId" TEXT,
    "emailIngestId" TEXT,
    "leadLinkStatus" TEXT NOT NULL DEFAULT 'unlinked',
    "status" TEXT NOT NULL DEFAULT 'open',
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Conversation_tenantId_classificationDecisionId_fkey" FOREIGN KEY ("tenantId", "classificationDecisionId") REFERENCES "EmailClassificationDecision" ("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Conversation_tenantId_emailIngestId_fkey" FOREIGN KEY ("tenantId", "emailIngestId") REFERENCES "EmailIngest" ("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Conversation" (
    "id", "tenantId", "leadId", "campaignId", "channel", "channelAccountId", "ownerUserId", "externalThreadId", "customerName", "customerCompany", "customerHandle", "subject", "intent", "language", "preview", "aiDraft", "aiNote", "classificationConfidence", "status", "lastMessageAt", "createdAt", "updatedAt"
)
SELECT
    "id", "tenantId", "leadId", "campaignId", "channel", "channelAccountId", "ownerUserId", "externalThreadId", "customerName", "customerCompany", "customerHandle", "subject", "intent", "language", "preview", "aiDraft", "aiNote", "classificationConfidence", "status", "lastMessageAt", "createdAt", "updatedAt"
FROM "Conversation";
DROP TABLE "Conversation";
ALTER TABLE "new_Conversation" RENAME TO "Conversation";

CREATE UNIQUE INDEX "Conversation_tenantId_channel_channelAccountId_externalThreadId_key" ON "Conversation"("tenantId", "channel", "channelAccountId", "externalThreadId");
CREATE INDEX "Conversation_tenantId_status_lastMessageAt_idx" ON "Conversation"("tenantId", "status", "lastMessageAt");
CREATE INDEX "Conversation_tenantId_ownerUserId_status_lastMessageAt_idx" ON "Conversation"("tenantId", "ownerUserId", "status", "lastMessageAt");
CREATE INDEX "Conversation_tenantId_channel_channelAccountId_lastMessageAt_idx" ON "Conversation"("tenantId", "channel", "channelAccountId", "lastMessageAt");
CREATE INDEX "Conversation_leadId_idx" ON "Conversation"("leadId");
CREATE INDEX "Conversation_tenantId_salesCategory_lastMessageAt_idx" ON "Conversation"("tenantId", "salesCategory", "lastMessageAt");

CREATE UNIQUE INDEX "EmailIngest_tenantId_channelAccountId_uidValidity_mailboxUid_key"
ON "EmailIngest"("tenantId", "channelAccountId", "uidValidity", "mailboxUid");
CREATE INDEX "EmailIngest_tenantId_retentionExpiresAt_idx"
ON "EmailIngest"("tenantId", "retentionExpiresAt");
CREATE INDEX "EmailIngest_tenantId_channelAccountId_mailboxName_idx"
ON "EmailIngest"("tenantId", "channelAccountId", "mailboxName");

CREATE INDEX "EmailClassificationDecision_emailIngestId_idx"
ON "EmailClassificationDecision"("emailIngestId");
CREATE INDEX "EmailClassificationDecision_tenantId_category_createdAt_idx"
ON "EmailClassificationDecision"("tenantId", "category", "createdAt");
CREATE INDEX "EmailClassificationOverride_tenantId_emailIngestId_createdAt_idx"
ON "EmailClassificationOverride"("tenantId", "emailIngestId", "createdAt");

CREATE UNIQUE INDEX "CompanyDomain_tenantId_normalizedDomain_key"
ON "CompanyDomain"("tenantId", "normalizedDomain");
CREATE INDEX "CompanyDomain_tenantId_companyId_idx"
ON "CompanyDomain"("tenantId", "companyId");

CREATE INDEX "LeadSemanticAnalysis_tenantId_leadId_createdAt_idx"
ON "LeadSemanticAnalysis"("tenantId", "leadId", "createdAt");
CREATE INDEX "LeadScoreSnapshot_tenantId_leadId_createdAt_idx"
ON "LeadScoreSnapshot"("tenantId", "leadId", "createdAt");
CREATE UNIQUE INDEX "LeadScoreJob_tenantId_dedupeKey_key"
ON "LeadScoreJob"("tenantId", "dedupeKey");
CREATE INDEX "LeadScoreJob_tenantId_status_scheduledAt_idx"
ON "LeadScoreJob"("tenantId", "status", "scheduledAt");
CREATE INDEX "LeadScoreJob_tenantId_leadId_idx"
ON "LeadScoreJob"("tenantId", "leadId");

CREATE UNIQUE INDEX "WorkspaceMember_tenantId_email_key"
ON "WorkspaceMember"("tenantId", "email");
CREATE INDEX "WorkspaceMember_tenantId_status_idx"
ON "WorkspaceMember"("tenantId", "status");
CREATE INDEX "AssignmentHistory_tenantId_leadId_createdAt_idx"
ON "AssignmentHistory"("tenantId", "leadId", "createdAt");
CREATE INDEX "AssignmentHistory_tenantId_assigneeMemberId_createdAt_idx"
ON "AssignmentHistory"("tenantId", "assigneeMemberId", "createdAt");
CREATE INDEX "QuoteTask_tenantId_leadId_status_idx"
ON "QuoteTask"("tenantId", "leadId", "status");
CREATE INDEX "QuoteTask_tenantId_ownerMemberId_status_idx"
ON "QuoteTask"("tenantId", "ownerMemberId", "status");
