-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "SearchJob" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "queryJson" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "cacheState" TEXT NOT NULL DEFAULT 'miss',
    "resultCount" INTEGER NOT NULL DEFAULT 0,
    "sourceIds" JSONB NOT NULL,
    "resultsJson" JSONB NOT NULL,
    "error" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "SearchJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchJobKey" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,

    CONSTRAINT "SearchJobKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchSource" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "providerId" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL,
    "requestId" TEXT,
    "license" TEXT NOT NULL DEFAULT '',
    "error" JSONB,

    CONSTRAINT "SearchSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketBriefArtifact" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productProfileVersion" TEXT NOT NULL,
    "productProfileFingerprint" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "canonicalJson" JSONB NOT NULL,
    "evidenceRefs" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketBriefArtifact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuyerSearchStrategyArtifact" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productProfileVersion" TEXT NOT NULL,
    "productProfileFingerprint" TEXT NOT NULL,
    "marketBriefVersion" TEXT NOT NULL,
    "marketBriefFingerprint" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "canonicalJson" JSONB NOT NULL,
    "evidenceRefs" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BuyerSearchStrategyArtifact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscoveryStrategyBinding" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "discoveryRunId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productProfileVersion" TEXT NOT NULL,
    "productProfileFingerprint" TEXT NOT NULL,
    "marketBriefVersion" TEXT NOT NULL,
    "marketBriefFingerprint" TEXT NOT NULL,
    "strategyVersion" TEXT NOT NULL,
    "strategyFingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiscoveryStrategyBinding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QualificationFeedbackLineage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "artifactType" TEXT NOT NULL,
    "artifactId" TEXT NOT NULL,
    "artifactVersion" TEXT NOT NULL,
    "artifactFingerprint" TEXT NOT NULL,
    "parentArtifactType" TEXT,
    "parentArtifactId" TEXT,
    "parentArtifactVersion" TEXT,
    "parentArtifactFingerprint" TEXT,
    "metadata" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QualificationFeedbackLineage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NormalizedOutcomeEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "contactId" TEXT,
    "campaignId" TEXT,
    "channel" TEXT NOT NULL,
    "outcomeType" TEXT NOT NULL,
    "providerEventId" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "rawEventPayload" JSONB NOT NULL,
    "evidenceRefs" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NormalizedOutcomeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Company" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "dedupKey" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "importYetiSlug" TEXT,
    "domain" TEXT,
    "website" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "country" TEXT,
    "state" TEXT,
    "city" TEXT,
    "category" TEXT,
    "rating" DOUBLE PRECISION,
    "reviewCount" INTEGER,
    "socialLinks" JSONB,
    "verificationStatus" TEXT NOT NULL DEFAULT 'unknown',
    "verificationSource" TEXT,
    "verificationCheckedAt" TIMESTAMP(3),
    "sourceIds" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Contact" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "dedupKey" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "title" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "linkedinUrl" TEXT,
    "verificationStatus" TEXT NOT NULL DEFAULT 'unknown',
    "verificationSource" TEXT,
    "verificationCheckedAt" TIMESTAMP(3),
    "emailVerifiedAt" TIMESTAMP(3),
    "sourceIds" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lead" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "createdByUserId" TEXT,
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
    "currentCredibilityScore" DOUBLE PRECISION,
    "currentMaturityScore" DOUBLE PRECISION,
    "currentPriorityScore" DOUBLE PRECISION,
    "conversionProbability" DOUBLE PRECISION,
    "conversionState" TEXT NOT NULL DEFAULT 'uncalibrated',
    "scoreUpdatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadEvidence" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT,
    "companyId" TEXT NOT NULL,
    "contactId" TEXT,
    "providerId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "claim" TEXT NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL,
    "observedAt" TIMESTAMP(3),
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "license" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "LeadEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderUsage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "providerId" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "credits" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalCallCount" INTEGER NOT NULL DEFAULT 0,
    "cachedCallCount" INTEGER NOT NULL DEFAULT 0,
    "newCallCount" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "requestId" TEXT,
    "searchJobId" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProviderUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerificationResult" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL DEFAULT '',
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VerificationResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadStageHistory" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT NOT NULL,
    "fromStage" TEXT NOT NULL,
    "toStage" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadStageHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChannelAccount" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "provider" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "displayName" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'connected',
    "authMode" TEXT NOT NULL DEFAULT 'smtp',
    "smtpHost" TEXT,
    "smtpPort" INTEGER,
    "imapHost" TEXT,
    "imapPort" INTEGER,
    "security" TEXT NOT NULL DEFAULT 'ssl',
    "username" TEXT NOT NULL DEFAULT '',
    "encryptedSecret" TEXT NOT NULL DEFAULT '',
    "dailyLimit" INTEGER NOT NULL DEFAULT 40,
    "minDelayMinutes" INTEGER NOT NULL DEFAULT 6,
    "replySyncEnabled" BOOLEAN NOT NULL DEFAULT true,
    "sentToday" INTEGER NOT NULL DEFAULT 0,
    "sentTodayDate" TEXT NOT NULL DEFAULT '',
    "lastSentAt" TIMESTAMP(3),
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "lastError" TEXT,
    "lastTestAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChannelAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Template" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "name" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'email',
    "currentVersionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TemplateVersion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "templateId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "subject" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL,
    "variables" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TemplateVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TemplateApproval" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "templateId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "allowedVariables" JSONB NOT NULL,
    "audienceConditions" JSONB NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'email',
    "sendWindowStart" TEXT,
    "sendWindowEnd" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "dailyCap" INTEGER NOT NULL DEFAULT 40,
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "TemplateApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "name" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'email',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "pauseReason" TEXT,
    "templateId" TEXT,
    "templateVersionId" TEXT,
    "channelAccountId" TEXT,
    "stats" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignAudience" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "campaignId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CampaignAudience_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignStep" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "campaignId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "dayOffset" INTEGER NOT NULL DEFAULT 0,
    "subject" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CampaignStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SendJob" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "campaignId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "stepId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "scheduledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retryScheduledAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SendJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SendAttempt" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "sendJobId" TEXT NOT NULL,
    "channelAccountId" TEXT,
    "providerMessageId" TEXT,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "attemptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SendAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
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
    "classificationConfidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "salesCategory" TEXT,
    "salesCategoryConfidence" DOUBLE PRECISION,
    "classificationDecisionId" TEXT,
    "emailIngestId" TEXT,
    "leadLinkStatus" TEXT NOT NULL DEFAULT 'unlinked',
    "status" TEXT NOT NULL DEFAULT 'open',
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppAccount" (
    "id" TEXT NOT NULL,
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
    "authAttemptStartedAt" TIMESTAMP(3),
    "authAttemptExpiresAt" TIMESTAMP(3),
    "reconnectAllowedAt" TIMESTAMP(3),
    "consecutiveAuthFailures" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppJob" (
    "id" TEXT NOT NULL,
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
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppEvent" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "providerEventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "leaseExpiresAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "processedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WhatsAppEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "conversationId" TEXT NOT NULL,
    "channelAccountId" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'email',
    "direction" TEXT NOT NULL,
    "fromName" TEXT NOT NULL DEFAULT '',
    "fromHandle" TEXT NOT NULL DEFAULT '',
    "toHandle" TEXT NOT NULL DEFAULT '',
    "originalText" TEXT NOT NULL,
    "providerMessageId" TEXT NOT NULL DEFAULT '',
    "mailboxName" TEXT,
    "uidValidity" TEXT,
    "mailboxUid" TEXT,
    "rfcMessageId" TEXT NOT NULL DEFAULT '',
    "inReplyTo" TEXT NOT NULL DEFAULT '',
    "references" JSONB,
    "status" TEXT NOT NULL DEFAULT 'received',
    "sendAttemptToken" TEXT,
    "sendStartedAt" TIMESTAMP(3),
    "sendReviewRequiredAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailSyncState" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "channelAccountId" TEXT NOT NULL,
    "mailboxName" TEXT NOT NULL DEFAULT 'INBOX',
    "uidValidity" TEXT NOT NULL DEFAULT '',
    "highestUid" TEXT NOT NULL DEFAULT '0',
    "retryUids" JSONB NOT NULL,
    "lastSuccessAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailSyncState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailIngest" (
    "id" TEXT NOT NULL,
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

    CONSTRAINT "EmailIngest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailClassificationDecision" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "emailIngestId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "route" TEXT NOT NULL DEFAULT 'uncertain',
    "reasonCodes" JSONB NOT NULL,
    "evidenceReferences" JSONB NOT NULL,
    "ruleVersion" TEXT NOT NULL DEFAULT '',
    "classifierVersion" TEXT NOT NULL DEFAULT '',
    "modelVersion" TEXT NOT NULL DEFAULT '',
    "language" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailClassificationDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailClassificationOverride" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "emailIngestId" TEXT NOT NULL,
    "decisionId" TEXT,
    "category" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "actorMemberId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailClassificationOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyDomain" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "companyId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "normalizedDomain" TEXT NOT NULL,
    "verificationStatus" TEXT NOT NULL DEFAULT 'unknown',
    "verificationSource" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyDomain_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadSemanticAnalysis" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT NOT NULL,
    "trigger" TEXT NOT NULL DEFAULT 'inbound_email',
    "signals" JSONB NOT NULL,
    "evidenceReferences" JSONB NOT NULL,
    "warnings" JSONB NOT NULL,
    "modelVersion" TEXT NOT NULL DEFAULT '',
    "promptVersion" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadSemanticAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadScoreSnapshot" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT NOT NULL,
    "credibilityScore" DOUBLE PRECISION,
    "maturityScore" DOUBLE PRECISION,
    "priorityScore" DOUBLE PRECISION,
    "conversionProbability" DOUBLE PRECISION,
    "conversionState" TEXT NOT NULL DEFAULT 'uncalibrated',
    "ruleVersion" TEXT NOT NULL DEFAULT '',
    "modelVersion" TEXT NOT NULL DEFAULT '',
    "promptVersion" TEXT NOT NULL DEFAULT '',
    "trigger" TEXT NOT NULL DEFAULT 'inbound_email',
    "evidenceReferences" JSONB NOT NULL,
    "reasons" JSONB NOT NULL,
    "warnings" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadScoreSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadScoreJob" (
    "id" TEXT NOT NULL,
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

    CONSTRAINT "LeadScoreJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceMember" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "email" TEXT NOT NULL,
    "displayName" TEXT NOT NULL DEFAULT '',
    "role" TEXT NOT NULL DEFAULT 'member',
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssignmentHistory" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT NOT NULL,
    "assigneeMemberId" TEXT NOT NULL,
    "previousOwnerMemberId" TEXT,
    "reason" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssignmentHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuoteTask" (
    "id" TEXT NOT NULL,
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

    CONSTRAINT "QuoteTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Attachment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "messageId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL DEFAULT 'application/octet-stream',
    "size" INTEGER NOT NULL DEFAULT 0,
    "storagePath" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Attachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuppressionEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "email" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "sourceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SuppressionEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UnsubscribeEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "email" TEXT NOT NULL,
    "leadId" TEXT,
    "campaignId" TEXT,
    "token" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UnsubscribeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobRun" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "kind" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "payload" JSONB NOT NULL,
    "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InteractionEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "leadId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InteractionEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentAsset" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "prompt" TEXT NOT NULL DEFAULT '',
    "productId" TEXT,
    "market" TEXT NOT NULL DEFAULT '',
    "channel" TEXT NOT NULL DEFAULT '',
    "role" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "textContent" TEXT,
    "filePath" TEXT,
    "mimeType" TEXT,
    "aivoJobId" TEXT,
    "operation" TEXT,
    "provider" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SearchJob_tenantId_createdAt_idx" ON "SearchJob"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SearchJobKey_tenantId_kind_key_key" ON "SearchJobKey"("tenantId", "kind", "key");

-- CreateIndex
CREATE INDEX "SearchSource_tenantId_providerId_idx" ON "SearchSource"("tenantId", "providerId");

-- CreateIndex
CREATE INDEX "MarketBriefArtifact_tenantId_productId_version_idx" ON "MarketBriefArtifact"("tenantId", "productId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "MarketBriefArtifact_tenantId_productId_version_key" ON "MarketBriefArtifact"("tenantId", "productId", "version");

-- CreateIndex
CREATE INDEX "BuyerSearchStrategyArtifact_tenantId_productId_version_idx" ON "BuyerSearchStrategyArtifact"("tenantId", "productId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "BuyerSearchStrategyArtifact_tenantId_productId_version_key" ON "BuyerSearchStrategyArtifact"("tenantId", "productId", "version");

-- CreateIndex
CREATE INDEX "DiscoveryStrategyBinding_tenantId_productId_createdAt_idx" ON "DiscoveryStrategyBinding"("tenantId", "productId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DiscoveryStrategyBinding_tenantId_discoveryRunId_key" ON "DiscoveryStrategyBinding"("tenantId", "discoveryRunId");

-- CreateIndex
CREATE INDEX "QualificationFeedbackLineage_tenant_lead_chronology_idx" ON "QualificationFeedbackLineage"("tenantId", "leadId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "QualificationFeedbackLineage_parent_identity_idx" ON "QualificationFeedbackLineage"("tenantId", "leadId", "parentArtifactType", "parentArtifactId", "parentArtifactVersion", "parentArtifactFingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "QualificationFeedbackLineage_idempotency_key" ON "QualificationFeedbackLineage"("tenantId", "leadId", "artifactType", "artifactId", "artifactVersion", "artifactFingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "QualificationFeedbackLineage_immutable_version_key" ON "QualificationFeedbackLineage"("tenantId", "leadId", "artifactType", "artifactId", "artifactVersion");

-- CreateIndex
CREATE INDEX "NormalizedOutcomeEvent_tenant_lead_chronology_idx" ON "NormalizedOutcomeEvent"("tenantId", "leadId", "observedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "NormalizedOutcomeEvent_tenant_provider_event_key" ON "NormalizedOutcomeEvent"("tenantId", "providerEventId");

-- CreateIndex
CREATE INDEX "Company_tenantId_idx" ON "Company"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "Company_tenantId_dedupKey_key" ON "Company"("tenantId", "dedupKey");

-- CreateIndex
CREATE INDEX "Contact_tenantId_companyId_idx" ON "Contact"("tenantId", "companyId");

-- CreateIndex
CREATE INDEX "Contact_tenantId_email_idx" ON "Contact"("tenantId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "Contact_tenantId_dedupKey_key" ON "Contact"("tenantId", "dedupKey");

-- CreateIndex
CREATE INDEX "Lead_tenantId_stage_idx" ON "Lead"("tenantId", "stage");

-- CreateIndex
CREATE INDEX "Lead_tenantId_createdByUserId_idx" ON "Lead"("tenantId", "createdByUserId");

-- CreateIndex
CREATE INDEX "Lead_tenantId_ownerMemberId_idx" ON "Lead"("tenantId", "ownerMemberId");

-- CreateIndex
CREATE UNIQUE INDEX "Lead_tenantId_dedupKey_key" ON "Lead"("tenantId", "dedupKey");

-- CreateIndex
CREATE UNIQUE INDEX "Lead_tenantId_id_key" ON "Lead"("tenantId", "id");

-- CreateIndex
CREATE INDEX "LeadEvidence_tenantId_companyId_idx" ON "LeadEvidence"("tenantId", "companyId");

-- CreateIndex
CREATE INDEX "LeadEvidence_leadId_idx" ON "LeadEvidence"("leadId");

-- CreateIndex
CREATE INDEX "ProviderUsage_tenantId_recordedAt_idx" ON "ProviderUsage"("tenantId", "recordedAt");

-- CreateIndex
CREATE INDEX "VerificationResult_tenantId_leadId_idx" ON "VerificationResult"("tenantId", "leadId");

-- CreateIndex
CREATE INDEX "LeadStageHistory_tenantId_leadId_idx" ON "LeadStageHistory"("tenantId", "leadId");

-- CreateIndex
CREATE INDEX "ChannelAccount_tenantId_status_idx" ON "ChannelAccount"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ChannelAccount_tenantId_email_key" ON "ChannelAccount"("tenantId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "ChannelAccount_tenantId_id_key" ON "ChannelAccount"("tenantId", "id");

-- CreateIndex
CREATE INDEX "Template_tenantId_idx" ON "Template"("tenantId");

-- CreateIndex
CREATE INDEX "TemplateVersion_tenantId_templateId_idx" ON "TemplateVersion"("tenantId", "templateId");

-- CreateIndex
CREATE UNIQUE INDEX "TemplateVersion_templateId_version_key" ON "TemplateVersion"("templateId", "version");

-- CreateIndex
CREATE INDEX "TemplateApproval_tenantId_templateId_idx" ON "TemplateApproval"("tenantId", "templateId");

-- CreateIndex
CREATE INDEX "Campaign_tenantId_status_idx" ON "Campaign"("tenantId", "status");

-- CreateIndex
CREATE INDEX "CampaignAudience_tenantId_campaignId_idx" ON "CampaignAudience"("tenantId", "campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignAudience_campaignId_leadId_key" ON "CampaignAudience"("campaignId", "leadId");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignStep_campaignId_position_key" ON "CampaignStep"("campaignId", "position");

-- CreateIndex
CREATE INDEX "SendJob_tenantId_status_scheduledAt_idx" ON "SendJob"("tenantId", "status", "scheduledAt");

-- CreateIndex
CREATE UNIQUE INDEX "SendJob_campaignId_leadId_stepId_key" ON "SendJob"("campaignId", "leadId", "stepId");

-- CreateIndex
CREATE INDEX "SendAttempt_tenantId_sendJobId_idx" ON "SendAttempt"("tenantId", "sendJobId");

-- CreateIndex
CREATE INDEX "SendAttempt_providerMessageId_idx" ON "SendAttempt"("providerMessageId");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_status_lastMessageAt_idx" ON "Conversation"("tenantId", "status", "lastMessageAt");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_ownerUserId_status_lastMessageAt_idx" ON "Conversation"("tenantId", "ownerUserId", "status", "lastMessageAt");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_channel_channelAccountId_lastMessageA_idx" ON "Conversation"("tenantId", "channel", "channelAccountId", "lastMessageAt");

-- CreateIndex
CREATE INDEX "Conversation_leadId_idx" ON "Conversation"("leadId");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_salesCategory_lastMessageAt_idx" ON "Conversation"("tenantId", "salesCategory", "lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_tenantId_channel_channelAccountId_externalThre_key" ON "Conversation"("tenantId", "channel", "channelAccountId", "externalThreadId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppAccount_sessionKey_key" ON "WhatsAppAccount"("sessionKey");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppAccount_credentialStorageKey_key" ON "WhatsAppAccount"("credentialStorageKey");

-- CreateIndex
CREATE INDEX "WhatsAppAccount_tenantId_ownerUserId_status_idx" ON "WhatsAppAccount"("tenantId", "ownerUserId", "status");

-- CreateIndex
CREATE INDEX "WhatsAppAccount_status_workerHeartbeatAt_idx" ON "WhatsAppAccount"("status", "workerHeartbeatAt");

-- CreateIndex
CREATE INDEX "WhatsAppJob_status_availableAt_leaseExpiresAt_idx" ON "WhatsAppJob"("status", "availableAt", "leaseExpiresAt");

-- CreateIndex
CREATE INDEX "WhatsAppJob_accountId_status_createdAt_idx" ON "WhatsAppJob"("accountId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppJob_accountId_idempotencyKey_key" ON "WhatsAppJob"("accountId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "WhatsAppEvent_status_availableAt_leaseExpiresAt_idx" ON "WhatsAppEvent"("status", "availableAt", "leaseExpiresAt");

-- CreateIndex
CREATE INDEX "WhatsAppEvent_accountId_status_createdAt_idx" ON "WhatsAppEvent"("accountId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppEvent_accountId_providerEventId_key" ON "WhatsAppEvent"("accountId", "providerEventId");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_idx" ON "Message"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "Message_tenantId_channelAccountId_providerMessageId_idx" ON "Message"("tenantId", "channelAccountId", "providerMessageId");

-- CreateIndex
CREATE INDEX "Message_tenantId_channelAccountId_rfcMessageId_idx" ON "Message"("tenantId", "channelAccountId", "rfcMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "Message_channelAccountId_mailboxName_uidValidity_mailboxUid_key" ON "Message"("channelAccountId", "mailboxName", "uidValidity", "mailboxUid");

-- CreateIndex
CREATE INDEX "EmailSyncState_tenantId_channelAccountId_idx" ON "EmailSyncState"("tenantId", "channelAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailSyncState_channelAccountId_mailboxName_key" ON "EmailSyncState"("channelAccountId", "mailboxName");

-- CreateIndex
CREATE INDEX "EmailIngest_tenantId_retentionExpiresAt_idx" ON "EmailIngest"("tenantId", "retentionExpiresAt");

-- CreateIndex
CREATE INDEX "EmailIngest_tenantId_channelAccountId_mailboxName_idx" ON "EmailIngest"("tenantId", "channelAccountId", "mailboxName");

-- CreateIndex
CREATE UNIQUE INDEX "EmailIngest_tenantId_channelAccountId_uidValidity_mailboxUi_key" ON "EmailIngest"("tenantId", "channelAccountId", "uidValidity", "mailboxUid");

-- CreateIndex
CREATE UNIQUE INDEX "EmailIngest_tenantId_id_key" ON "EmailIngest"("tenantId", "id");

-- CreateIndex
CREATE INDEX "EmailClassificationDecision_emailIngestId_idx" ON "EmailClassificationDecision"("emailIngestId");

-- CreateIndex
CREATE INDEX "EmailClassificationDecision_tenantId_category_createdAt_idx" ON "EmailClassificationDecision"("tenantId", "category", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "EmailClassificationDecision_tenantId_id_key" ON "EmailClassificationDecision"("tenantId", "id");

-- CreateIndex
CREATE INDEX "EmailClassificationOverride_tenantId_emailIngestId_createdA_idx" ON "EmailClassificationOverride"("tenantId", "emailIngestId", "createdAt");

-- CreateIndex
CREATE INDEX "CompanyDomain_tenantId_companyId_idx" ON "CompanyDomain"("tenantId", "companyId");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyDomain_tenantId_normalizedDomain_key" ON "CompanyDomain"("tenantId", "normalizedDomain");

-- CreateIndex
CREATE INDEX "LeadSemanticAnalysis_tenantId_leadId_createdAt_idx" ON "LeadSemanticAnalysis"("tenantId", "leadId", "createdAt");

-- CreateIndex
CREATE INDEX "LeadScoreSnapshot_tenantId_leadId_createdAt_idx" ON "LeadScoreSnapshot"("tenantId", "leadId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LeadScoreSnapshot_tenantId_id_key" ON "LeadScoreSnapshot"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "LeadScoreSnapshot_tenantId_leadId_id_key" ON "LeadScoreSnapshot"("tenantId", "leadId", "id");

-- CreateIndex
CREATE INDEX "LeadScoreJob_tenantId_status_scheduledAt_idx" ON "LeadScoreJob"("tenantId", "status", "scheduledAt");

-- CreateIndex
CREATE INDEX "LeadScoreJob_tenantId_leadId_idx" ON "LeadScoreJob"("tenantId", "leadId");

-- CreateIndex
CREATE UNIQUE INDEX "LeadScoreJob_tenantId_dedupeKey_key" ON "LeadScoreJob"("tenantId", "dedupeKey");

-- CreateIndex
CREATE INDEX "WorkspaceMember_tenantId_status_idx" ON "WorkspaceMember"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceMember_tenantId_email_key" ON "WorkspaceMember"("tenantId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceMember_tenantId_id_key" ON "WorkspaceMember"("tenantId", "id");

-- CreateIndex
CREATE INDEX "AssignmentHistory_tenantId_leadId_createdAt_idx" ON "AssignmentHistory"("tenantId", "leadId", "createdAt");

-- CreateIndex
CREATE INDEX "AssignmentHistory_tenantId_assigneeMemberId_createdAt_idx" ON "AssignmentHistory"("tenantId", "assigneeMemberId", "createdAt");

-- CreateIndex
CREATE INDEX "QuoteTask_tenantId_leadId_status_idx" ON "QuoteTask"("tenantId", "leadId", "status");

-- CreateIndex
CREATE INDEX "QuoteTask_tenantId_ownerMemberId_status_idx" ON "QuoteTask"("tenantId", "ownerMemberId", "status");

-- CreateIndex
CREATE INDEX "Attachment_messageId_idx" ON "Attachment"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "SuppressionEntry_tenantId_email_key" ON "SuppressionEntry"("tenantId", "email");

-- CreateIndex
CREATE INDEX "UnsubscribeEvent_tenantId_email_idx" ON "UnsubscribeEvent"("tenantId", "email");

-- CreateIndex
CREATE INDEX "JobRun_status_runAt_idx" ON "JobRun"("status", "runAt");

-- CreateIndex
CREATE UNIQUE INDEX "JobRun_tenantId_kind_idempotencyKey_key" ON "JobRun"("tenantId", "kind", "idempotencyKey");

-- CreateIndex
CREATE INDEX "ReviewItem_tenantId_status_idx" ON "ReviewItem"("tenantId", "status");

-- CreateIndex
CREATE INDEX "InteractionEvent_tenantId_leadId_idx" ON "InteractionEvent"("tenantId", "leadId");

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_tenantId_ownerMemberId_fkey" FOREIGN KEY ("tenantId", "ownerMemberId") REFERENCES "WorkspaceMember"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_tenantId_id_currentScoreSnapshotId_fkey" FOREIGN KEY ("tenantId", "id", "currentScoreSnapshotId") REFERENCES "LeadScoreSnapshot"("tenantId", "leadId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_tenantId_classificationDecisionId_fkey" FOREIGN KEY ("tenantId", "classificationDecisionId") REFERENCES "EmailClassificationDecision"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_tenantId_emailIngestId_fkey" FOREIGN KEY ("tenantId", "emailIngestId") REFERENCES "EmailIngest"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailIngest" ADD CONSTRAINT "EmailIngest_tenantId_channelAccountId_fkey" FOREIGN KEY ("tenantId", "channelAccountId") REFERENCES "ChannelAccount"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailClassificationDecision" ADD CONSTRAINT "EmailClassificationDecision_tenantId_emailIngestId_fkey" FOREIGN KEY ("tenantId", "emailIngestId") REFERENCES "EmailIngest"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailClassificationOverride" ADD CONSTRAINT "EmailClassificationOverride_emailIngestId_fkey" FOREIGN KEY ("emailIngestId") REFERENCES "EmailIngest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailClassificationOverride" ADD CONSTRAINT "EmailClassificationOverride_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "EmailClassificationDecision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyDomain" ADD CONSTRAINT "CompanyDomain_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadSemanticAnalysis" ADD CONSTRAINT "LeadSemanticAnalysis_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadScoreSnapshot" ADD CONSTRAINT "LeadScoreSnapshot_tenantId_leadId_fkey" FOREIGN KEY ("tenantId", "leadId") REFERENCES "Lead"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadScoreJob" ADD CONSTRAINT "LeadScoreJob_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssignmentHistory" ADD CONSTRAINT "AssignmentHistory_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssignmentHistory" ADD CONSTRAINT "AssignmentHistory_assigneeMemberId_fkey" FOREIGN KEY ("assigneeMemberId") REFERENCES "WorkspaceMember"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteTask" ADD CONSTRAINT "QuoteTask_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteTask" ADD CONSTRAINT "QuoteTask_ownerMemberId_fkey" FOREIGN KEY ("ownerMemberId") REFERENCES "WorkspaceMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;
