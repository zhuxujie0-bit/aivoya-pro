import type { ChannelAccountRecord, EmailErrorCode } from "../email-service"
import type { ConversationEvidenceContext } from "../inbound-email-ai"
import type { InboxIntent, ParsedInboundEmail } from "../inbound-email-message"
import type { SalesMailCategory } from "../email/sales-mail-types"
import type {
  AcceptedSalesEmailContext,
  SalesEmailClassificationContext,
} from "../email/sales-email-processing"
import type { EmailClassificationOverrideRecord } from "../email/email-classification-repository"
import type { EmailIdentityResolution } from "../crm/email-identity-resolution"
import type { ConversionEstimate } from "../crm/conversion-estimator"
import type { RequestActor } from "../request-actor"

export interface EmailSyncStateRecord {
  tenantId: string
  channelAccountId: string
  mailboxName: "INBOX"
  uidValidity: string
  highestUid: string
  retryUids: string[]
  lastSuccessAt: Date | null
  lastError: string | null
  updatedAt: Date
}

export type EmailSyncCheckpointResult = { status: "committed" | "stale" }

export type AiDraftClaimResult =
  | {
      status: "claimed"
      claimToken: string
      previousStatus: string
    }
  | { status: "existing" | "busy" | "stale" | "ineligible" }

export const LIVE_CONVERSATION_CATEGORY_FILTERS = [
  "all_valid",
  "customer_buyer",
  "qualified_prospect",
  "uncertain",
] as const
export type LiveConversationCategoryFilter = typeof LIVE_CONVERSATION_CATEGORY_FILTERS[number]

export interface LiveConversationCounts {
  all_valid: number
  customer_buyer: number
  qualified_prospect: number
  uncertain: number
  unreadCount: number
  averageFirstResponseMinutes: number | null
}

export interface ReclassifiedConversationRecord {
  conversationId: string
  salesCategory: SalesMailCategory
  leadId: string | null
  classificationConfidence: number | null
  override: EmailClassificationOverrideRecord
}

export interface ConversationUserStatePatch {
  starred?: boolean
  read?: boolean
  archived?: boolean
}

export interface ConversationUserStateResult {
  starred: boolean
  read: boolean
  archived: boolean
}

export interface MessageTranslationRecord {
  id: string
  originalText: string
  translatedText: string | null
  translatedLanguage: string | null
  translationSourceHash: string | null
  translatedAt: Date | null
}

export type InboundEmailRepositoryErrorCode =
  | "conversation_not_found"
  | "classification_conflict"
  | "invalid_state"

export class InboundEmailRepositoryError extends Error {
  readonly code: InboundEmailRepositoryErrorCode

  constructor(code: InboundEmailRepositoryErrorCode, message: string) {
    super(message)
    this.name = "InboundEmailRepositoryError"
    this.code = code
  }
}

export interface InboundEmailRepository {
  listSyncableAccounts(tenantId: string): Promise<ChannelAccountRecord[]>
  markChannelAccountError(tenantId: string, accountId: string, errorCode: EmailErrorCode): Promise<void>
  getSyncState(tenantId: string, channelAccountId: string, mailboxName: "INBOX"): Promise<EmailSyncStateRecord | null>
  saveSyncState(state: Omit<EmailSyncStateRecord, "updatedAt">): Promise<void>
  commitSyncProgress(input: {
    tenantId: string
    channelAccountId: string
    mailboxName: "INBOX"
    observedState: Pick<EmailSyncStateRecord, "uidValidity" | "updatedAt"> | null
    uidValidity: string
    highestUid: string
    successfulRetryUids: string[]
    unrecoverableRetryUids?: string[]
    failedUids: string[]
    lastSuccessAt: Date
    lastError: string | null
  }): Promise<EmailSyncCheckpointResult>
  findProcessed(identity: {
    tenantId: string
    channelAccountId: string
    mailboxName: string
    uidValidity: string
    uid: string
    rfcMessageId: string
  }): Promise<boolean>
  findPendingUncertain(identity: {
    tenantId: string
    channelAccountId: string
    mailboxName: string
    uidValidity: string
    uid: string
  }): Promise<{ emailIngestId: string; decisionId: string; overrideId?: string } | null>
  cleanupExpiredFiltered(tenantId: string): Promise<number>
  findConversationForInbound(
    tenantId: string,
    channelAccountIdOrMessage: string | ParsedInboundEmail,
    message?: ParsedInboundEmail,
  ): Promise<{ id: string } | null>
  loadSalesEmailClassificationContext(
    tenantId: string,
    message: ParsedInboundEmail,
  ): Promise<SalesEmailClassificationContext>
  loadAcceptedSalesEmailContext(
    tenantId: string,
    conversationId: string,
  ): Promise<AcceptedSalesEmailContext | null>
  persistInboundMessage(input: {
    tenantId: string
    channelAccountId: string
    conversationId?: string
    message: ParsedInboundEmail
    classification?: {
      emailIngestId: string
      decisionId: string
      overrideId?: string
    }
  }): Promise<{
    conversationId: string
    inserted: boolean
    identityResolution?: EmailIdentityResolution
  }>
  loadConversationMessages(conversationId: string): Promise<Array<{ direction: "incoming" | "outgoing"; text: string }>>
  loadEvidenceForSender(tenantId: string, sender: string): Promise<ConversationEvidenceContext>
  claimAiDraftGeneration(input: {
    tenantId: string
    conversationId: string
    expectedMessageId: string
    skipExisting: boolean
    claimedAt: Date
  }): Promise<AiDraftClaimResult>
  releaseAiDraftGeneration(input: {
    tenantId: string
    conversationId: string
    expectedMessageId: string
    claimToken: string
    previousStatus: string
  }): Promise<void>
  saveAiDraft(input: {
    tenantId: string
    conversationId: string
    intent: InboxIntent
    confidence: number
    language: string
    aiNote: string
    paragraphs: string[]
    evidence: ConversationEvidenceContext["evidence"]
  } & ({
    expectedMessageId: string
    claimToken: string
    previousStatus: string
  } | {
    expectedMessageId?: never
    claimToken?: never
    previousStatus?: never
  })): Promise<{ status: "saved" | "stale" }>
  listLiveConversations(
    actor: RequestActor | string,
    category?: LiveConversationCategoryFilter,
  ): Promise<LiveConversationRecord[]>
  findLiveConversation(actor: RequestActor | string, conversationId: string): Promise<LiveConversationRecord | null>
  countLiveConversations(actor: RequestActor | string): Promise<LiveConversationCounts>
  reclassifyConversation(input: {
    tenantId: string
    conversationId: string
    salesCategory: SalesMailCategory
    reason: string
    actorMemberId: string | null
    idempotencyKey: string
  }): Promise<ReclassifiedConversationRecord>
  updateConversationUserState(
    actor: RequestActor,
    conversationId: string,
    patch: ConversationUserStatePatch,
  ): Promise<ConversationUserStateResult | null>
  findMessageForTranslation(
    actor: RequestActor,
    conversationId: string,
    messageId: string,
  ): Promise<MessageTranslationRecord | null>
  saveMessageTranslation(input: {
    actor: RequestActor
    conversationId: string
    messageId: string
    originalText: string
    translatedText: string
    translatedLanguage: string
    translationSourceHash: string
    translatedAt: Date
  }): Promise<MessageTranslationRecord | null>
}

export type ConversationDraftRepository = InboundEmailRepository

export interface LiveConversationRecord {
  id: string
  externalThreadId: string
  channel: "email" | "linkedin" | "whatsapp"
  status: string
  channelAccountId: string | null
  ownerUserId: string | null
  canReply: boolean
  subject: string
  customerName: string
  customerCompany?: string | null
  customerHandle: string
  intent: InboxIntent
  language: string
  preview: string
  unread: number
  aiNote?: string
  confidence: number
  salesCategory?: "customer_buyer" | "qualified_prospect" | "uncertain"
  salesClassificationConfidence?: number | null
  leadId?: string | null
  credibilityScore?: number | null
  maturityScore?: number | null
  priorityScore?: number | null
  conversionProbability?: number | null
  conversionState?: "uncalibrated" | "calibrated"
  conversionEstimate?: ConversionEstimate
  scoreUpdatedAt?: string | null
  lastMessageAt: string
  starred?: boolean
  read?: boolean
  archived?: boolean
  draft?: { paragraphs: string[]; evidence: ConversationEvidenceContext["evidence"] } | null
  messages: Array<{
    id: string
    direction: "incoming" | "outgoing"
    text: string
    status: string
    createdAt: string
    translatedText?: string | null
    translatedLanguage?: string | null
    translatedAt?: string | null
    attachment?: { name: string; mimeType?: string; size: number; url?: string }
    attachments?: Array<{ name: string; mimeType: string; size: number; url?: string }>
  }>
  customer?: {
    company: string | null
    country: string
    city: string
    contactName: string
    contactTitle: string
    stage: string
    scores: unknown
  }
}

