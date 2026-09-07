import { randomUUID } from "node:crypto"

import { Prisma, type PrismaClient } from "@prisma/client"

import { prisma as defaultPrisma } from "./db"
import { ownershipPrismaWhere } from "./lead-ownership"
import type { ChannelAccountRecord, EmailErrorCode } from "./email-service"
import type { ConversationEvidenceContext } from "./inbound-email-ai"
import {
  normalizeEmailSubject,
  orderedThreadCandidates,
  type InboxIntent,
  type ParsedInboundEmail,
} from "./inbound-email-message"
import { SALES_MAIL_CATEGORIES, type SalesMailCategory } from "./email/sales-mail-types"
import type {
  AcceptedSalesEmailContext,
  SalesEmailClassificationContext,
} from "./email/sales-email-processing"
import {
  emailRestoreOverrideId,
  type EmailClassificationOverrideRecord,
} from "./email/email-classification-repository"
import {
  createPrismaEmailClassificationRepository,
  ensureEmailClassificationOverride,
} from "./email/email-classification-prisma-repository"
import {
  EmailIdentityRollbackError,
  normalizeIdentityEmail,
  resolveAcceptedEmailIdentity,
  validateRollbackAmbiguity,
  type ContactIdentityMatch,
  type EmailIdentityResolution,
} from "./crm/email-identity-resolution"
import { createPrismaCrmRepository } from "./crm/crm-prisma-repository"
import { enqueueLeadScoreJob } from "./crm/lead-score-prisma-repository"
import { estimateConversion, type ConversionEstimate } from "./crm/conversion-estimator"
import type { RequestActor } from "./request-actor"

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

const AI_DRAFT_CLAIM_PREFIX = "draft-generating/v1/"
const AI_DRAFT_CLAIM_LEASE_MS = 60_000
// Keep the inbox response bounded: the UI loads complete message histories and
// enrichment for every returned conversation, so an unbounded tenant query can
// otherwise make the endpoint grow linearly without a response-time ceiling.
const LIVE_CONVERSATION_LIST_LIMIT = 200

interface LiveConversationMessageRow {
  id: string
  conversationId: string
  direction: string
  originalText: string
  status: string
  readAt: Date | null
  createdAt: Date
  receivedAt: Date | null
  sentAt: Date | null
  translatedText: string | null
  translatedLanguage: string | null
  translatedAt: Date | null
}

interface LiveConversationAttachmentRow {
  id: string
  messageId: string
  fileName: string
  mimeType: string
  size: number
  createdAt: Date
}

interface LiveConversationLeadRow {
  id: string
  companyId: string
  contactId: string | null
  currentCredibilityScore: number | null
  currentMaturityScore: number | null
  currentPriorityScore: number | null
  stage: string
  verificationStatus: string
  conversionProbability: number | null
  conversionState: string
  scoreUpdatedAt: Date | null
  scores: Prisma.JsonValue
}

interface LiveConversationIdentity {
  company: { name: string; country: string | null; city: string | null } | null
  contact: { fullName: string; title: string | null } | null
}

interface BatchedConversationRelations {
  messagesByConversation: Map<string, LiveConversationMessageRow[]>
  attachmentsByMessage: Map<string, LiveConversationAttachmentRow[]>
}

export function createPrismaInboundEmailRepository(
  client: PrismaClient = defaultPrisma,
  _options: { legacyActor?: RequestActor } = {},
): InboundEmailRepository {
  const classifications = createPrismaEmailClassificationRepository(client)
  const maxCleanupBatchesPerRun = 2
  return {
    async listSyncableAccounts(tenantId) {
      const rows = await client.channelAccount.findMany({
        where: {
          tenantId,
          replySyncEnabled: true,
          status: { in: ["connected", "warming"] },
          imapHost: { not: null },
        },
        orderBy: { updatedAt: "desc" },
      })
      return rows
    },
    async markChannelAccountError(tenantId, accountId, errorCode) {
      await client.channelAccount.updateMany({
        where: { tenantId, id: accountId },
        data: { status: "error", lastError: errorCode },
      })
    },

    async getSyncState(tenantId, channelAccountId, mailboxName) {
      const row = await client.emailSyncState.findFirst({
        where: { tenantId, channelAccountId, mailboxName },
      })
      if (!row) return null
      return {
        tenantId: row.tenantId,
        channelAccountId: row.channelAccountId,
        mailboxName: "INBOX",
        uidValidity: row.uidValidity,
        highestUid: row.highestUid,
        retryUids: stringArray(row.retryUids),
        lastSuccessAt: row.lastSuccessAt,
        lastError: row.lastError,
        updatedAt: row.updatedAt,
      }
    },

    async saveSyncState(state) {
      const updated = await client.emailSyncState.updateMany({
        where: {
          tenantId: state.tenantId,
          channelAccountId: state.channelAccountId,
          mailboxName: state.mailboxName,
        },
        data: {
          uidValidity: state.uidValidity,
          highestUid: state.highestUid,
          retryUids: state.retryUids,
          lastSuccessAt: state.lastSuccessAt,
          lastError: state.lastError,
        },
      })
      if (updated.count === 1) return
      try {
        await client.emailSyncState.create({
          data: {
            tenantId: state.tenantId,
            channelAccountId: state.channelAccountId,
            mailboxName: state.mailboxName,
            uidValidity: state.uidValidity,
            highestUid: state.highestUid,
            retryUids: state.retryUids,
            lastSuccessAt: state.lastSuccessAt,
            lastError: state.lastError,
          },
        })
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          const retried = await client.emailSyncState.updateMany({
            where: {
              tenantId: state.tenantId,
              channelAccountId: state.channelAccountId,
              mailboxName: state.mailboxName,
            },
            data: {
              uidValidity: state.uidValidity,
              highestUid: state.highestUid,
              retryUids: state.retryUids,
              lastSuccessAt: state.lastSuccessAt,
              lastError: state.lastError,
            },
          })
          if (retried.count === 1) return
          throw new InboundEmailRepositoryError(
            "invalid_state",
            `Email sync state already exists for ${state.channelAccountId}/${state.mailboxName} under another tenant`,
          )
        }
        throw error
      }
    },

    async commitSyncProgress(input) {
      if (!input.observedState) {
        const current = await client.emailSyncState.findFirst({
          where: {
            tenantId: input.tenantId,
            channelAccountId: input.channelAccountId,
            mailboxName: input.mailboxName,
          },
          select: { id: true },
        })
        if (current) return { status: "stale" }
        try {
          await client.emailSyncState.create({
            data: {
              tenantId: input.tenantId,
              channelAccountId: input.channelAccountId,
              mailboxName: input.mailboxName,
              uidValidity: input.uidValidity,
              highestUid: input.highestUid,
              retryUids: uniqueSortedUids(input.failedUids),
              lastSuccessAt: input.lastSuccessAt,
              lastError: input.lastError,
            },
          })
          return { status: "committed" }
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            return { status: "stale" }
          }
          throw error
        }
      }

      if (input.uidValidity !== input.observedState.uidValidity) {
        const committed = await client.$transaction(async (transaction) => {
          const reset = await transaction.emailSyncState.updateMany({
            where: {
              tenantId: input.tenantId,
              channelAccountId: input.channelAccountId,
              mailboxName: input.mailboxName,
              uidValidity: input.observedState!.uidValidity,
              updatedAt: input.observedState!.updatedAt,
            },
            data: {
              uidValidity: input.uidValidity,
              highestUid: input.highestUid,
              retryUids: uniqueSortedUids(input.failedUids),
              lastSuccessAt: input.lastSuccessAt,
              lastError: input.lastError,
            },
          })
          if (reset.count !== 1) return false
          await expireUnrecoverableRestores(
            transaction,
            input,
            input.observedState!.uidValidity,
          )
          return true
        })
        return { status: committed ? "committed" : "stale" }
      }

      for (let attempt = 0; attempt < 12; attempt += 1) {
        const current = await client.emailSyncState.findFirst({
          where: {
            tenantId: input.tenantId,
            channelAccountId: input.channelAccountId,
            mailboxName: input.mailboxName,
          },
        })
        if (
          !current
          || current.tenantId !== input.tenantId
          || current.uidValidity !== input.observedState.uidValidity
        ) return { status: "stale" }
        const completedRetries = new Set([
          ...input.successfulRetryUids,
          ...(input.unrecoverableRetryUids ?? []),
        ])
        const retryUids = uniqueSortedUids([
          ...stringArray(current.retryUids).filter((uid) => !completedRetries.has(uid)),
          ...input.failedUids,
        ])
        const highestUid = maxMailboxUid(current.highestUid, input.highestUid)
        const committed = await client.$transaction(async (transaction) => {
          const updated = await transaction.emailSyncState.updateMany({
            where: {
              id: current.id,
              tenantId: input.tenantId,
              updatedAt: current.updatedAt,
              uidValidity: current.uidValidity,
            },
            data: {
              tenantId: input.tenantId,
              uidValidity: input.uidValidity,
              highestUid,
              retryUids,
              lastSuccessAt: input.lastSuccessAt,
              lastError: input.lastError,
            },
          })
          if (updated.count !== 1) return false
          await expireUnrecoverableRestores(transaction, input, input.uidValidity)
          return true
        })
        if (committed) return { status: "committed" }
      }
      return { status: "stale" }
    },

    async findProcessed(identity) {
      const ingest = await client.emailIngest.findFirst({
        where: {
          tenantId: identity.tenantId,
          channelAccountId: identity.channelAccountId,
          uidValidity: identity.uidValidity,
          mailboxUid: identity.uid,
        },
        select: {
          sourceState: true,
          decisions: { select: { route: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
        },
      })
      if (ingest?.sourceState === "expired"
        || (ingest?.sourceState !== "restore_pending" && ingest?.decisions[0]?.route === "excluded")) return true

      const row = await client.message.findFirst({
        where: {
          tenantId: identity.tenantId,
          channelAccountId: identity.channelAccountId,
          OR: [
            {
              mailboxName: identity.mailboxName,
              uidValidity: identity.uidValidity,
              mailboxUid: identity.uid,
            },
            ...(identity.rfcMessageId ? [{ rfcMessageId: identity.rfcMessageId }] : []),
          ],
        },
        select: { id: true },
      })
      return Boolean(row)
    },

    async findPendingUncertain(identity) {
      const ingest = await client.emailIngest.findFirst({
        where: {
          tenantId: identity.tenantId,
          channelAccountId: identity.channelAccountId,
          uidValidity: identity.uidValidity,
          mailboxUid: identity.uid,
        },
        include: {
          decisions: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] },
          overrides: {
            where: { category: "uncertain" },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          },
        },
      })
      if (!ingest) return null
      const decision = ingest.decisions[0]
      if (!decision) return null
      const expectedOverrideId = emailRestoreOverrideId(identity.tenantId, ingest.id, decision.id)
      const override = ingest.overrides.find((item) => item.id === expectedOverrideId
        && item.decisionId === decision.id && item.reason === "filtered_mail_restore")
      if (ingest.sourceState === "restore_pending" && override) {
        return { emailIngestId: ingest.id, decisionId: decision.id, overrideId: override.id }
      }
      return decision.route === "uncertain"
        ? { emailIngestId: ingest.id, decisionId: decision.id }
        : null
    },

    async cleanupExpiredFiltered(tenantId) {
      let total = 0
      for (let batchNumber = 0; batchNumber < maxCleanupBatchesPerRun; batchNumber += 1) {
        const batch = await classifications.cleanupExpiredFiltered({ tenantId, limit: 100 })
        total += batch.deleted
        if (batch.deleted < 100) return total
      }
      return total
    },

    async findConversationForInbound(tenantId, channelAccountIdOrMessage, maybeMessage) {
      const message = typeof channelAccountIdOrMessage === "string" ? maybeMessage : channelAccountIdOrMessage
      if (!message) return null
      const channelAccountId = typeof channelAccountIdOrMessage === "string" ? channelAccountIdOrMessage : undefined
      return findInboundConversation(client, tenantId, message, channelAccountId)
    },

    async loadSalesEmailClassificationContext(tenantId, message) {
      const [matchedConversation, verifiedOutboundParent, accounts, exactContacts] = await Promise.all([
        findInboundConversation(client, tenantId, message),
        hasVerifiedOutboundParent(client, tenantId, message),
        client.channelAccount.findMany({
          where: { tenantId },
          select: { email: true },
        }),
        createPrismaCrmRepository(client).findExactEmailContacts({
          tenantId,
          normalizedEmail: normalizeIdentityEmail(message.fromAddress),
        }),
      ])
      const conversation = matchedConversation
        ? await client.conversation.findFirst({
            where: { tenantId, id: matchedConversation.id, channel: "email" },
            select: {
              id: true,
              campaignId: true,
              leadId: true,
              salesCategory: true,
              leadLinkStatus: true,
            },
          })
        : null
      const safeExactContact = exactContacts.length === 1 && !exactContacts[0].identityConflict
      const trustedConversationLead = conversation?.leadId
        && conversation.leadLinkStatus === "linked"
        && (
          conversation.salesCategory === "customer_buyer"
          || conversation.salesCategory === "qualified_prospect"
        )
        ? await client.lead.findFirst({
            where: { tenantId, id: conversation.leadId },
            select: { id: true },
          })
        : null
      const conversationCampaignLink = conversation?.campaignId && conversation.leadId
        ? await campaignRecipientLink(
            client,
            tenantId,
            conversation.campaignId,
            [conversation.leadId],
          )
        : null
      const headerCampaignLink = !conversationCampaignLink && message.classificationMetadata.headers.campaignId
        ? await hasCampaignRecipientLink(
            client,
            tenantId,
            message.classificationMetadata.headers.campaignId,
            exactContacts,
          )
        : null
      const activeCampaignLink = conversationCampaignLink ?? headerCampaignLink
      const hasCampaignMatch = Boolean(activeCampaignLink)
      const linkage = {
        ...(safeExactContact ? { hasContactMatch: true } : {}),
        ...(trustedConversationLead || verifiedOutboundParent ? { hasThreadMatch: true } : {}),
        ...(hasCampaignMatch ? { hasCampaignMatch: true } : {}),
      }
      const internalDomains = [...new Set(accounts.flatMap(({ email }) => {
        const domain = normalizedEmailDomain(email)
        return domain ? [domain] : []
      }))].sort()
      return {
        ...(conversation ? { conversationId: conversation.id } : {}),
        internalDomains,
        linkage,
        ...(conversationCampaignLink ? {
          linkedCampaignSchedule: conversationCampaignLink,
        } : {}),
      }
    },

    async loadAcceptedSalesEmailContext(tenantId, conversationId) {
      const conversation = await client.conversation.findFirst({
        where: { tenantId, id: conversationId, channel: "email" },
        select: {
          leadId: true,
          leadLinkStatus: true,
          salesCategory: true,
          aiDraft: true,
        },
      })
      if (!conversation) return null
      const [latestIncoming, linkedLead] = await Promise.all([
        client.message.findFirst({
          where: {
            tenantId,
            conversationId,
            direction: "incoming",
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true, status: true },
        }),
        conversation.leadLinkStatus === "linked" && conversation.leadId
          ? client.lead.findFirst({
              where: { tenantId, id: conversation.leadId },
              select: { id: true },
            })
          : null,
      ])
      const acceptedCategory = conversation.salesCategory === "customer_buyer"
        || conversation.salesCategory === "qualified_prospect"
      return {
        leadId: linkedLead?.id ?? null,
        messageId: latestIncoming?.id ?? null,
        draftEligible: Boolean(
          acceptedCategory
          && linkedLead,
        ),
        draftExists: Boolean(
          conversation.aiDraft !== null
          && latestIncoming?.status === "draft-suggested",
        ),
      }
    },

    async persistInboundMessage(input) {
      let persistNewInbound: (
        transaction: Prisma.TransactionClient,
        input: Parameters<InboundEmailRepository["persistInboundMessage"]>[0],
        forcedIdentityResolution?: EmailIdentityResolution,
      ) => Promise<{
        conversationId: string
        inserted: boolean
        identityResolution?: EmailIdentityResolution
      }>
      const persistAttempt = (forcedIdentityResolution?: EmailIdentityResolution) =>
        client.$transaction(async (transaction) => {
          const existing = await transaction.message.findFirst({
            where: {
              tenantId: input.tenantId,
              channelAccountId: input.channelAccountId,
              mailboxName: input.message.mailboxName,
              uidValidity: input.message.uidValidity,
              mailboxUid: input.message.uid,
            },
            select: { conversationId: true },
          })
          if (existing) {
            if (input.classification?.overrideId) {
              const ingest = await transaction.emailIngest.findFirst({
                where: {
                  id: input.classification.emailIngestId,
                  tenantId: input.tenantId,
                  channelAccountId: input.channelAccountId,
                  mailboxName: input.message.mailboxName,
                  uidValidity: input.message.uidValidity,
                  mailboxUid: input.message.uid,
                  sourceState: "restore_pending",
                },
                include: {
                  decisions: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
                },
              })
              const decision = ingest?.decisions[0]
              const expectedOverrideId = decision
                ? emailRestoreOverrideId(input.tenantId, ingest.id, decision.id)
                : ""
              const override = expectedOverrideId === input.classification.overrideId
                ? await transaction.emailClassificationOverride.findFirst({
                    where: {
                      id: expectedOverrideId,
                      tenantId: input.tenantId,
                      emailIngestId: ingest!.id,
                      decisionId: decision!.id,
                      category: "uncertain",
                      reason: "filtered_mail_restore",
                    },
                  })
                : null
              if (!override || decision?.id !== input.classification.decisionId) {
                throw new Error("Inbound restore classification is invalid")
              }
              const restored = await transaction.conversation.updateMany({
                where: {
                  tenantId: input.tenantId,
                  id: existing.conversationId,
                  emailIngestId: ingest!.id,
                  classificationDecisionId: decision.id,
                },
                data: {
                  salesCategory: "uncertain",
                  salesCategoryConfidence: 0,
                  leadId: null,
                  leadLinkStatus: "unlinked",
                  aiDraft: Prisma.JsonNull,
                  aiNote: "",
                },
              })
              if (restored.count !== 1) {
                throw new Error("Inbound restore conversation linkage is invalid")
              }
              await transaction.emailIngest.update({
                where: { id: ingest!.id },
                data: { sourceState: "available" },
              })
            }
            if (forcedIdentityResolution?.status === "ambiguous") {
              await transaction.conversation.updateMany({
                where: { tenantId: input.tenantId, id: existing.conversationId },
                data: { leadLinkStatus: "ambiguous" },
              })
            }
            return {
              conversationId: existing.conversationId,
              inserted: false,
              ...(forcedIdentityResolution ? { identityResolution: forcedIdentityResolution } : {}),
            }
          }

          return persistNewInbound(transaction, input, forcedIdentityResolution)
        })
      const attemptWithDuplicateRecovery = async (
        forcedIdentityResolution?: EmailIdentityResolution,
      ) => {
        try {
          return await persistAttempt(forcedIdentityResolution)
        } catch (error) {
          if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error
          const existing = await client.message.findFirst({
            where: {
              tenantId: input.tenantId,
              channelAccountId: input.channelAccountId,
              mailboxName: input.message.mailboxName,
              uidValidity: input.message.uidValidity,
              mailboxUid: input.message.uid,
            },
            select: { conversationId: true },
          })
          if (!existing) throw error
          if (forcedIdentityResolution?.status === "ambiguous") {
            await client.conversation.updateMany({
              where: { tenantId: input.tenantId, id: existing.conversationId },
              data: { leadLinkStatus: "ambiguous" },
            })
          }
          return {
            conversationId: existing.conversationId,
            inserted: false,
            ...(forcedIdentityResolution ? { identityResolution: forcedIdentityResolution } : {}),
          }
        }
      }
      try {
        persistNewInbound = async (
          transaction: Prisma.TransactionClient,
          input: Parameters<InboundEmailRepository["persistInboundMessage"]>[0],
          forcedIdentityResolution?: EmailIdentityResolution,
        ) => {
          let storedClassification: StoredInboundClassification | undefined
          if (input.classification) {
            const ingest = await transaction.emailIngest.findFirst({
              where: {
                tenantId: input.tenantId,
                id: input.classification.emailIngestId,
                channelAccountId: input.channelAccountId,
                mailboxName: input.message.mailboxName,
                uidValidity: input.message.uidValidity,
                mailboxUid: input.message.uid,
              },
              include: { decisions: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 } },
            })
            const decision = ingest?.decisions[0]
            if (!decision || decision.id !== input.classification.decisionId) {
              throw new Error("Inbound classification is not the current decision for the mailbox message")
            }

            const expectedOverrideId = emailRestoreOverrideId(input.tenantId, input.classification.emailIngestId, decision.id)
            const override = ingest.sourceState === "restore_pending" && input.classification.overrideId === expectedOverrideId
              ? await transaction.emailClassificationOverride.findFirst({
                    where: {
                      id: expectedOverrideId,
                      tenantId: input.tenantId,
                      emailIngestId: input.classification.emailIngestId,
                      decisionId: decision.id,
                      category: "uncertain",
                      reason: "filtered_mail_restore",
                    },
                  })
              : null
            if (override) {
              storedClassification = {
                emailIngestId: input.classification.emailIngestId,
                decisionId: decision.id,
                category: "uncertain",
                confidence: 0,
                route: "uncertain",
                restored: true,
              }
            } else if (decision.route === "excluded") {
              throw new Error("Excluded email cannot create an inbound conversation")
            } else {
              storedClassification = {
                emailIngestId: input.classification.emailIngestId,
                decisionId: decision.id,
                category: storedSalesCategory(decision.category),
                confidence: decision.confidence,
                route: decision.route === "accepted" ? "accepted" : "uncertain",
                restored: false,
              }
              if (decision.route !== "accepted" && decision.route !== "uncertain") {
                throw new Error("Unsupported inbound classification route")
              }
            }
          }

          let conversation
          if (input.conversationId) {
            const owned = await transaction.conversation.findFirst({
              where: { tenantId: input.tenantId, id: input.conversationId },
              select: { id: true, leadId: true, aiDraft: true, aiNote: true },
            })
            if (!owned) throw new Error("Inbound conversation was not found")
            if (storedClassification?.route === "uncertain" && (owned.leadId || owned.aiDraft || owned.aiNote)) {
              throw new Error("Uncertain email cannot enter a lead-bearing or draft-bearing conversation")
            }
            conversation = await transaction.conversation.update({
              where: { id: owned.id },
              data: {
                customerName: input.message.fromName,
                customerHandle: input.message.fromAddress,
                subject: input.message.subject,
                preview: preview(input.message.text),
                status: "open",
                lastMessageAt: input.message.receivedAt,
                ...classificationFields(storedClassification),
              },
            })
          } else {
            conversation = await transaction.conversation.create({
              data: {
                tenantId: input.tenantId,
                channel: "email",
                externalThreadId: inboundThreadId(input.channelAccountId, input.message),
                customerName: input.message.fromName,
                customerCompany: domainCompany(input.message.fromAddress),
                customerHandle: input.message.fromAddress,
                subject: input.message.subject,
                preview: preview(input.message.text),
                status: "open",
                lastMessageAt: input.message.receivedAt,
                ...classificationFields(storedClassification),
              },
            })
          }

          const created = await transaction.message.create({
            data: {
              tenantId: input.tenantId,
              conversationId: conversation.id,
              channelAccountId: input.channelAccountId,
              channel: "email",
              direction: "incoming",
              fromName: input.message.fromName,
              fromHandle: input.message.fromAddress,
              toHandle: input.message.toAddress,
              originalText: input.message.text,
              providerMessageId: input.message.rfcMessageId,
              mailboxName: input.message.mailboxName,
              uidValidity: input.message.uidValidity,
              mailboxUid: input.message.uid,
              rfcMessageId: input.message.rfcMessageId,
              inReplyTo: input.message.inReplyTo,
              references: input.message.references,
              status: "received",
              receivedAt: input.message.receivedAt,
              createdAt: input.message.receivedAt,
            },
          })
          if (input.message.attachments.length) {
            await transaction.attachment.createMany({
              data: input.message.attachments.map((attachment) => ({
                tenantId: input.tenantId,
                messageId: created.id,
                fileName: attachment.fileName,
                mimeType: attachment.mimeType,
                size: attachment.size,
              })),
            })
          }
          if (storedClassification?.restored) {
            await transaction.emailIngest.update({
              where: { id: storedClassification.emailIngestId },
              data: { sourceState: "available" },
            })
          }
          const identityResolution = forcedIdentityResolution ?? (storedClassification?.route === "accepted"
            ? await resolveAcceptedEmailIdentity({
              tenantId: input.tenantId,
              conversationId: conversation.id,
              senderEmail: input.message.fromAddress,
              senderName: input.message.fromName,
            }, createPrismaCrmRepository(transaction, { transactionScoped: true }))
            : undefined)
          if (forcedIdentityResolution?.status === "ambiguous") {
            await transaction.conversation.updateMany({
              where: { tenantId: input.tenantId, id: conversation.id },
              data: { leadLinkStatus: "ambiguous" },
            })
          }
          return {
            conversationId: conversation.id,
            inserted: true,
            ...(identityResolution ? { identityResolution } : {}),
          }
        }
        return await attemptWithDuplicateRecovery()
      } catch (error) {
        if (error instanceof EmailIdentityRollbackError) {
          const resolution = await validateRollbackAmbiguity(
            input.tenantId,
            error.resolution,
            createPrismaCrmRepository(client),
          )
          return attemptWithDuplicateRecovery(resolution)
        }
        throw error
      }
    },

    async loadConversationMessages(conversationId) {
      const rows = await client.message.findMany({
        where: { conversationId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { direction: true, originalText: true },
      })
      return rows
        .filter((row): row is typeof row & { direction: "incoming" | "outgoing" } =>
          row.direction === "incoming" || row.direction === "outgoing")
        .map((row) => ({ direction: row.direction, text: row.originalText }))
    },

    async loadEvidenceForSender(tenantId, sender) {
      return loadEvidence(client, tenantId, sender)
    },

    async claimAiDraftGeneration(input) {
      return client.$transaction(async (transaction): Promise<AiDraftClaimResult> => {
        const conversation = await transaction.conversation.findFirst({
          where: {
            tenantId: input.tenantId,
            id: input.conversationId,
            channel: "email",
            salesCategory: { in: ["customer_buyer", "qualified_prospect"] },
            leadId: { not: null },
            leadLinkStatus: "linked",
          },
          select: { leadId: true, aiDraft: true },
        })
        if (!conversation?.leadId) return { status: "ineligible" }
        const linkedLead = await transaction.lead.findFirst({
          where: { tenantId: input.tenantId, id: conversation.leadId },
          select: { id: true },
        })
        if (!linkedLead) return { status: "ineligible" }

        const latestIncoming = await transaction.message.findFirst({
          where: {
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            direction: "incoming",
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true, status: true },
        })
        if (!latestIncoming || latestIncoming.id !== input.expectedMessageId) {
          return { status: "stale" }
        }
        if (input.skipExisting && conversation.aiDraft !== null && latestIncoming.status === "draft-suggested") {
          return { status: "existing" }
        }

        const conversationClaims = await transaction.message.findMany({
          where: {
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            direction: "incoming",
            status: { startsWith: AI_DRAFT_CLAIM_PREFIX },
          },
          select: { id: true, status: true },
        })
        const anotherActiveClaim = conversationClaims.some((message) => {
          if (message.id === latestIncoming.id) return false
          const claim = parseAiDraftClaim(message.status)
          return !claim || input.claimedAt.getTime() - claim.claimedAtMs < AI_DRAFT_CLAIM_LEASE_MS
        })
        if (anotherActiveClaim) return { status: "busy" }

        const existingClaim = parseAiDraftClaim(latestIncoming.status)
        if (latestIncoming.status.startsWith(AI_DRAFT_CLAIM_PREFIX)) {
          if (!existingClaim || input.claimedAt.getTime() - existingClaim.claimedAtMs < AI_DRAFT_CLAIM_LEASE_MS) {
            return { status: "busy" }
          }
        }
        const previousStatus = existingClaim?.previousStatus ?? latestIncoming.status
        const claimToken = aiDraftClaimToken(input.claimedAt, previousStatus)
        const claimed = await transaction.message.updateMany({
          where: {
            tenantId: input.tenantId,
            id: input.expectedMessageId,
            conversationId: input.conversationId,
            direction: "incoming",
            status: latestIncoming.status,
          },
          data: { status: claimToken },
        })
        return claimed.count === 1
          ? { status: "claimed", claimToken, previousStatus }
          : { status: "busy" }
      })
    },

    async releaseAiDraftGeneration(input) {
      await client.message.updateMany({
        where: {
          tenantId: input.tenantId,
          id: input.expectedMessageId,
          conversationId: input.conversationId,
          direction: "incoming",
          status: input.claimToken,
        },
        data: { status: input.previousStatus },
      })
    },

    async saveAiDraft(input) {
      if (!input.expectedMessageId) {
        return client.$transaction(async (transaction) => {
          const latestIncoming = await transaction.message.findFirst({
            where: {
              tenantId: input.tenantId,
              conversationId: input.conversationId,
              direction: "incoming",
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: { id: true },
          })
          if (!latestIncoming) return { status: "stale" as const }
          const updated = await transaction.conversation.updateMany({
            where: {
              tenantId: input.tenantId,
              id: input.conversationId,
              channel: { in: ["whatsapp", "linkedin"] },
            },
            data: {
              intent: input.intent,
              classificationConfidence: input.confidence,
              language: input.language,
              aiNote: input.aiNote,
              aiDraft: { paragraphs: input.paragraphs, evidence: input.evidence },
            },
          })
          if (updated.count !== 1) return { status: "stale" as const }
          await transaction.message.update({
            where: { id: latestIncoming.id },
            data: { status: "draft-suggested" },
          })
          return { status: "saved" as const }
        })
      }
      return client.$transaction(async (transaction): Promise<{ status: "saved" | "stale" }> => {
        const conversation = await transaction.conversation.findFirst({
          where: {
            tenantId: input.tenantId,
            id: input.conversationId,
            channel: "email",
            salesCategory: { in: ["customer_buyer", "qualified_prospect"] },
            leadId: { not: null },
            leadLinkStatus: "linked",
          },
          select: { leadId: true },
        })
        const linkedLead = conversation?.leadId
          ? await transaction.lead.findFirst({
              where: { tenantId: input.tenantId, id: conversation.leadId },
              select: { id: true },
            })
          : null
        const latestIncoming = await transaction.message.findFirst({
          where: {
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            direction: "incoming",
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true },
        })
        if (!linkedLead || latestIncoming?.id !== input.expectedMessageId) {
          await transaction.message.updateMany({
            where: {
              tenantId: input.tenantId,
              id: input.expectedMessageId,
              conversationId: input.conversationId,
              status: input.claimToken,
            },
            data: { status: input.previousStatus },
          })
          return { status: "stale" }
        }

        const consumedClaim = await transaction.message.updateMany({
          where: {
            tenantId: input.tenantId,
            id: input.expectedMessageId,
            conversationId: input.conversationId,
            direction: "incoming",
            status: input.claimToken,
          },
          data: { status: "draft-suggested" },
        })
        if (consumedClaim.count !== 1) return { status: "stale" }

        const eligible = await transaction.conversation.updateMany({
          where: {
            tenantId: input.tenantId,
            id: input.conversationId,
            channel: "email",
            salesCategory: { in: ["customer_buyer", "qualified_prospect"] },
            leadId: linkedLead.id,
            leadLinkStatus: "linked",
          },
          data: {
            intent: input.intent,
            classificationConfidence: input.confidence,
            language: input.language,
            aiNote: input.aiNote,
            aiDraft: { paragraphs: input.paragraphs, evidence: input.evidence },
          },
        })
        if (eligible.count !== 1) {
          throw new Error("Conversation is not eligible for an AI draft")
        }
        return { status: "saved" }
      })
    },

    async listLiveConversations(actor, category) {
      const tenantId = typeof actor === "string" ? actor : actor.tenantId
      const categoryWhere = category === "all_valid"
        ? { OR: [
            { salesCategory: { in: ["customer_buyer", "qualified_prospect", "uncertain"] } },
            { salesCategory: null },
          ] }
        : category === "uncertain"
          ? { OR: [{ salesCategory: "uncertain" }, { salesCategory: null }] }
          : category ? { salesCategory: category } : {}
      // AND-combine with the ownership filter — both sides may carry their own OR.
      const scopeWhere = await memberConversationWhere(client, actor)
      const rows = await client.conversation.findMany({
        where: {
          tenantId,
          channel: "email",
          AND: [categoryWhere, scopeWhere],
        },
        orderBy: { lastMessageAt: "desc" },
        take: LIVE_CONVERSATION_LIST_LIMIT,
      })
      const relations = await loadConversationRelations(client, tenantId, rows)
      const visibleRows = rows.filter((row) => {
        const visibleCategory = visibleSalesCategory(row.salesCategory)
        return visibleCategory !== null && visibleCategory !== "uncertain"
      })
      const [evidenceBySender, linkedLeads] = await Promise.all([
        loadEvidenceBatch(client, tenantId, visibleRows),
        loadConversationLeads(client, tenantId, visibleRows),
      ])
      const linkedIdentities = await loadLeadIdentitiesBatch(client, tenantId, linkedLeads)
      const result: LiveConversationRecord[] = []
      for (const row of rows) {
        const messages = relations.messagesByConversation.get(row.id) ?? []
        const visibleCategory = visibleSalesCategory(row.salesCategory)
        if (!visibleCategory) continue
        const uncertain = visibleCategory === "uncertain"
        const context = uncertain ? null : evidenceBySender.get(normalizeIdentityEmail(row.customerHandle)) ?? { evidence: [] }
        const linkedLead = !uncertain && row.leadId ? linkedLeads.get(row.leadId) ?? null : null
        const linkedIdentity = linkedLead
          ? linkedIdentities.get(leadIdentityKey(linkedLead.companyId, linkedLead.contactId)) ?? null
          : null
        const customerName = normalizedIdentityText(linkedIdentity?.contact?.fullName)
          ?? normalizedIdentityText(context?.contact?.fullName)
          ?? normalizedIdentityText(row.customerName)
        const customerCompany = normalizedIdentityText(linkedIdentity?.company?.name)
          ?? normalizedIdentityText(context?.company?.name)
          ?? normalizedIdentityText(row.customerCompany)
        const draft = uncertain ? undefined : readDraft(row.aiDraft)
        const conversionState = linkedLead?.conversionState === "calibrated"
          ? "calibrated"
          : "uncalibrated"
        const conversionEstimate = linkedLead
          ? estimateConversion({
              credibility: linkedLead.currentCredibilityScore,
              maturity: linkedLead.currentMaturityScore,
              priority: linkedLead.currentPriorityScore,
              stage: linkedLead.stage,
              verificationStatus: linkedLead.verificationStatus,
              intent: row.intent,
              inboundCount: messages.filter((message) => message.direction === "incoming").length,
              outgoingCount: messages.filter((message) => message.direction === "outgoing").length,
              lastInteractionAt: row.lastMessageAt,
            })
          : undefined
        result.push({
          id: row.id,
          externalThreadId: row.externalThreadId,
          channel: "email",
          status: row.status,
          channelAccountId: row.channelAccountId,
          ownerUserId: row.ownerUserId,
          canReply: true,
          subject: row.subject,
          customerName: customerName ?? "",
          customerHandle: row.customerHandle,
          intent: inboxIntent(row.intent),
          language: row.language,
          preview: row.preview,
          unread: messages.filter((message) => message.direction === "incoming" && !message.readAt).length,
          confidence: row.classificationConfidence,
          salesCategory: visibleCategory,
          salesClassificationConfidence: row.salesCategoryConfidence,
          lastMessageAt: row.lastMessageAt.toISOString(),
          messages: messages.map((message) => ({
            id: message.id,
            direction: message.direction === "outgoing" ? "outgoing" : "incoming",
            text: message.originalText,
            status: message.status,
            createdAt: (message.receivedAt ?? message.sentAt ?? message.createdAt).toISOString(),
            translatedText: message.translatedText,
            translatedLanguage: message.translatedLanguage,
            translatedAt: message.translatedAt?.toISOString() ?? null,
            attachments: (relations.attachmentsByMessage.get(message.id) ?? []).map((attachment) => ({
              name: attachment.fileName,
              mimeType: attachment.mimeType,
              size: attachment.size,
              url: `/api/v1/attachments/${encodeURIComponent(attachment.id)}/content`,
            })),
          })),
          ...(!uncertain ? {
            customerCompany,
            aiNote: row.aiNote,
            leadId: linkedLead?.id ?? null,
            credibilityScore: linkedLead?.currentCredibilityScore ?? null,
            maturityScore: linkedLead?.currentMaturityScore ?? null,
            priorityScore: linkedLead?.currentPriorityScore ?? null,
            conversionProbability: conversionState === "calibrated"
              ? linkedLead?.conversionProbability ?? null
              : null,
            conversionState,
            conversionEstimate,
            scoreUpdatedAt: linkedLead?.scoreUpdatedAt?.toISOString() ?? null,
            draft,
            ...(linkedIdentity?.contact || context?.contact ? {
              customer: {
                company: customerCompany,
                country: linkedIdentity?.company?.country ?? context?.company?.country ?? "",
                city: linkedIdentity?.company?.city ?? context?.company?.city ?? "",
                contactName: customerName ?? "",
                contactTitle: linkedIdentity?.contact?.title ?? context?.contact?.title ?? "",
                stage: linkedLead?.stage ?? context?.lead?.stage ?? "new",
                scores: context?.lead?.scores ?? {},
              },
            } : {}),
          } : {}),
        })
      }
      if (!category || category === "all_valid") {
        result.push(...await listNonEmailConversations(client, actor, _options.legacyActor))
      }
      const ordered = result.sort((left, right) => right.lastMessageAt.localeCompare(left.lastMessageAt))
      if (typeof actor === "string" || ordered.length === 0) {
        return applyConversationUserStates(ordered, actor, [])
      }
      const states = await client.conversationUserState.findMany({
        where: {
          tenantId: actor.tenantId,
          userId: actor.userId,
          conversationId: { in: ordered.map((conversation) => conversation.id) },
        },
        select: {
          tenantId: true,
          conversationId: true,
          userId: true,
          starred: true,
          readAt: true,
          archivedAt: true,
        },
      })
      return applyConversationUserStates(ordered, actor, states)
    },

    async findLiveConversation(actor, conversationId) {
      const conversations = await this.listLiveConversations(actor, "all_valid")
      return conversations.find((conversation) => conversation.id === conversationId) ?? null
    },

    async countLiveConversations(actor) {
      const tenantId = typeof actor === "string" ? actor : actor.tenantId
      const scopeWhere = await memberConversationWhere(client, actor)
      const rows = await client.conversation.groupBy({
        by: ["salesCategory"],
        where: {
          tenantId,
          channel: "email",
          AND: [
            { OR: [
              { salesCategory: { in: ["customer_buyer", "qualified_prospect", "uncertain"] } },
              { salesCategory: null },
            ] },
            scopeWhere,
          ],
        },
        _count: { _all: true },
      })
      const counts: LiveConversationCounts = {
        all_valid: 0,
        customer_buyer: 0,
        qualified_prospect: 0,
        uncertain: 0,
        unreadCount: 0,
        averageFirstResponseMinutes: null,
      }
      for (const row of rows) {
        const category = visibleSalesCategory(row.salesCategory)
        if (!category) continue
        counts[category] = row._count._all
        counts.all_valid += row._count._all
      }

      const visibleConversations = await client.conversation.findMany({
        where: {
          tenantId,
          OR: [
            {
              channel: "email",
              AND: [
                { OR: [
                  { salesCategory: { in: ["customer_buyer", "qualified_prospect", "uncertain"] } },
                  { salesCategory: null },
                ] },
                scopeWhere,
              ],
            },
            {
              channel: { in: ["linkedin", "whatsapp"] },
              ...nonEmailConversationWhere(actor),
            },
          ],
        },
        select: { id: true },
      })
      const conversationIds = visibleConversations.map((conversation) => conversation.id)
      if (conversationIds.length === 0) return counts

      const [unreadCount, responseMessages] = await Promise.all([
        client.message.count({
          where: {
            tenantId,
            conversationId: { in: conversationIds },
            direction: "incoming",
            readAt: null,
          },
        }),
        // Only the columns used by the historical pairing scan are selected;
        // the direction predicate prevents unrelated message rows entering it.
        client.message.findMany({
          where: {
            tenantId,
            conversationId: { in: conversationIds },
            direction: { in: ["incoming", "outgoing"] },
          },
          orderBy: [{ conversationId: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          select: {
            conversationId: true,
            direction: true,
            createdAt: true,
            receivedAt: true,
            sentAt: true,
          },
        }),
      ])
      counts.unreadCount = unreadCount
      counts.averageFirstResponseMinutes = averageFirstResponseMinutes(responseMessages)
      return counts
    },

    async reclassifyConversation(input) {
      try {
        return await client.$transaction(async (transaction) => {
          const conversation = await transaction.conversation.findFirst({
          where: {
            tenantId: input.tenantId,
            id: input.conversationId,
            channel: "email",
          },
          select: {
            id: true,
            emailIngestId: true,
            classificationDecisionId: true,
            salesCategory: true,
            salesCategoryConfidence: true,
            leadId: true,
            customerHandle: true,
            customerName: true,
            customerCompany: true,
          },
        })
        if (!conversation) {
          throw new InboundEmailRepositoryError(
            "conversation_not_found",
            "Conversation was not found in the requested tenant",
          )
        }
        if (
          !conversation.emailIngestId
          || !conversation.classificationDecisionId
          || !SALES_MAIL_CATEGORIES.includes(conversation.salesCategory as SalesMailCategory)
        ) {
          throw new InboundEmailRepositoryError(
            "invalid_state",
            "Conversation does not have a mutable sales-mail classification",
          )
        }
        const latestDecision = await transaction.emailClassificationDecision.findFirst({
          where: {
            tenantId: input.tenantId,
            emailIngestId: conversation.emailIngestId,
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true },
        })
        if (latestDecision?.id !== conversation.classificationDecisionId) {
          throw new InboundEmailRepositoryError(
            "invalid_state",
            "Conversation classification is no longer the latest decision",
          )
        }
        const ensuredOverride = await ensureEmailClassificationOverride(transaction, {
          tenantId: input.tenantId,
          emailIngestId: conversation.emailIngestId,
          decisionId: conversation.classificationDecisionId,
          idempotencyKey: input.idempotencyKey,
          category: input.salesCategory,
          reason: input.reason,
          actorMemberId: input.actorMemberId,
        })
        const override = ensuredOverride.record
        if (!ensuredOverride.created) {
          return {
            conversationId: conversation.id,
            salesCategory: storedSalesCategory(conversation.salesCategory ?? ""),
            leadId: conversation.leadId,
            classificationConfidence: conversation.salesCategoryConfidence,
            override,
          }
        }
        const accepted = input.salesCategory === "customer_buyer"
          || input.salesCategory === "qualified_prospect"
        if (accepted) {
          await transaction.conversation.updateMany({
            where: {
              tenantId: input.tenantId,
              id: conversation.id,
              emailIngestId: conversation.emailIngestId,
              classificationDecisionId: conversation.classificationDecisionId,
            },
            data: { salesCategory: input.salesCategory },
          })
          const identity = await resolveAcceptedEmailIdentity({
            tenantId: input.tenantId,
            conversationId: conversation.id,
            senderEmail: conversation.customerHandle,
            senderName: conversation.customerName,
            companyHint: conversation.customerCompany,
          }, createPrismaCrmRepository(transaction, { transactionScoped: true }))
          if (identity.status !== "linked") {
            throw new InboundEmailRepositoryError(
              "classification_conflict",
              "Conversation identity could not be resolved safely",
            )
          }
        } else {
          await transaction.message.updateMany({
            where: {
              tenantId: input.tenantId,
              conversationId: conversation.id,
              direction: "incoming",
              status: "draft-suggested",
            },
            data: { status: "received" },
          })
          await transaction.conversation.updateMany({
            where: {
              tenantId: input.tenantId,
              id: conversation.id,
              emailIngestId: conversation.emailIngestId,
              classificationDecisionId: conversation.classificationDecisionId,
            },
            data: {
              salesCategory: input.salesCategory,
              leadId: null,
              leadLinkStatus: "unlinked",
              aiDraft: Prisma.JsonNull,
              aiNote: "",
            },
          })
        }
        const updated = await transaction.conversation.findFirst({
          where: {
            tenantId: input.tenantId,
            id: conversation.id,
            salesCategory: input.salesCategory,
          },
          select: {
            id: true,
            leadId: true,
            salesCategory: true,
            salesCategoryConfidence: true,
          },
        })
        if (!updated) {
          throw new InboundEmailRepositoryError(
            "classification_conflict",
            "Conversation classification changed concurrently",
          )
        }
        if (accepted && updated.leadId) {
          await enqueueLeadScoreJob(transaction, {
            tenantId: input.tenantId,
            leadId: updated.leadId,
            conversationId: updated.id,
            trigger: "manual_reclassification",
            triggerRef: override.id,
            idempotencyKey: `manual-sales-category/${input.idempotencyKey}`,
            requestedAt: override.createdAt,
          })
        }
        return {
          conversationId: updated.id,
          salesCategory: storedSalesCategory(updated.salesCategory ?? ""),
          leadId: updated.leadId,
          classificationConfidence: updated.salesCategoryConfidence,
          override,
        }
        })
      } catch (error) {
        if (error instanceof EmailIdentityRollbackError) {
          throw new InboundEmailRepositoryError(
            "classification_conflict",
            "Conversation identity changed concurrently",
          )
        }
        throw error
      }
    },

    async updateConversationUserState(actor, conversationId, patch) {
      const scopeWhere = await memberConversationWhere(client, actor)
      return client.$transaction(async (transaction) => {
        const conversation = await transaction.conversation.findFirst({
          where: {
            tenantId: actor.tenantId,
            id: conversationId,
            AND: [scopeWhere],
          },
          select: { id: true },
        })
        if (!conversation) return null
        const changedAt = new Date()
        const state = await transaction.conversationUserState.upsert({
          where: {
            conversationId_userId: {
              conversationId: conversation.id,
              userId: actor.userId,
            },
          },
          create: {
            tenantId: actor.tenantId,
            conversationId: conversation.id,
            userId: actor.userId,
            starred: patch.starred ?? false,
            readAt: patch.read ? changedAt : null,
            archivedAt: patch.archived ? changedAt : null,
          },
          update: {
            ...(patch.starred !== undefined ? { starred: patch.starred } : {}),
            ...(patch.read !== undefined ? { readAt: patch.read ? changedAt : null } : {}),
            ...(patch.archived !== undefined ? { archivedAt: patch.archived ? changedAt : null } : {}),
          },
          select: { starred: true, readAt: true, archivedAt: true },
        })
        return {
          starred: state.starred,
          read: state.readAt !== null,
          archived: state.archivedAt !== null,
        }
      })
    },

    async findMessageForTranslation(actor, conversationId, messageId) {
      const scopeWhere = await memberConversationWhere(client, actor)
      const conversation = await client.conversation.findFirst({
        where: { tenantId: actor.tenantId, id: conversationId, AND: [scopeWhere] },
        select: { id: true },
      })
      if (!conversation) return null
      return client.message.findFirst({
        where: { tenantId: actor.tenantId, conversationId: conversation.id, id: messageId },
        select: {
          id: true,
          originalText: true,
          translatedText: true,
          translatedLanguage: true,
          translationSourceHash: true,
          translatedAt: true,
        },
      })
    },

    async saveMessageTranslation(input) {
      const scopeWhere = await memberConversationWhere(client, input.actor)
      return client.$transaction(async (transaction) => {
        const conversation = await transaction.conversation.findFirst({
          where: {
            tenantId: input.actor.tenantId,
            id: input.conversationId,
            AND: [scopeWhere],
          },
          select: { id: true },
        })
        if (!conversation) return null
        const updated = await transaction.message.updateMany({
          where: {
            tenantId: input.actor.tenantId,
            conversationId: conversation.id,
            id: input.messageId,
            originalText: input.originalText,
          },
          data: {
            translatedText: input.translatedText,
            translatedLanguage: input.translatedLanguage,
            translationSourceHash: input.translationSourceHash,
            translatedAt: input.translatedAt,
          },
        })
        if (updated.count !== 1) return null
        return transaction.message.findFirst({
          where: {
            tenantId: input.actor.tenantId,
            conversationId: conversation.id,
            id: input.messageId,
          },
          select: {
            id: true,
            originalText: true,
            translatedText: true,
            translatedLanguage: true,
            translationSourceHash: true,
            translatedAt: true,
          },
        })
      })
    },
  }
}

export function applyConversationUserStates(
  conversations: readonly LiveConversationRecord[],
  actor: RequestActor | string,
  states: ReadonlyArray<{
    tenantId: string
    conversationId: string
    userId: string
    starred: boolean
    readAt: Date | null
    archivedAt: Date | null
  }>,
): LiveConversationRecord[] {
  const actorTenantId = typeof actor === "string" ? actor : actor.tenantId
  const actorUserId = typeof actor === "string" ? null : actor.userId
  const byConversation = new Map(
    states
      .filter((state) => state.tenantId === actorTenantId && state.userId === actorUserId)
      .map((state) => [state.conversationId, state]),
  )
  return conversations
    .map((conversation) => {
      const state = byConversation.get(conversation.id)
      return {
        ...conversation,
        starred: state?.starred ?? false,
        read: Boolean(state?.readAt),
        archived: Boolean(state?.archivedAt),
      }
    })
    .sort((left, right) => Number(Boolean(right.starred)) - Number(Boolean(left.starred)))
}

/**
 * Ownership filter for email conversations. System/admin actors are
 * unrestricted; members see conversations that are (a) explicitly owned by
 * them, (b) linked to a lead they can see (created by them OR assigned to one
 * of their workspace-member rows — same rule as the lead pool), or (c) spawned
 * by a campaign they created. A brand-new member therefore sees zero rows.
 */
async function memberConversationWhere(
  client: PrismaClient,
  actor: RequestActor | string,
): Promise<Prisma.ConversationWhereInput> {
  if (typeof actor === "string" || actor.role === "admin") return {}
  const tenantId = actor.tenantId
  const ownership = await ownershipPrismaWhere(client, tenantId, { userId: actor.userId })
  const [myLeads, myCampaigns] = await Promise.all([
    client.lead.findMany({ where: { tenantId, ...ownership }, select: { id: true } }),
    client.campaign.findMany({ where: { tenantId, createdByUserId: actor.userId }, select: { id: true } }),
  ])
  return {
    OR: [
      { ownerUserId: actor.userId },
      ...(myLeads.length ? [{ leadId: { in: myLeads.map((lead) => lead.id) } }] : []),
      ...(myCampaigns.length ? [{ campaignId: { in: myCampaigns.map((campaign) => campaign.id) } }] : []),
    ],
  }
}

async function listNonEmailConversations(
  client: PrismaClient,
  actor: RequestActor | string,
  legacyActor?: RequestActor,
): Promise<LiveConversationRecord[]> {
  const tenantId = typeof actor === "string" ? actor : actor.tenantId
  const actorFilter = nonEmailConversationWhere(actor, legacyActor)
  const rows = await client.conversation.findMany({
    where: { tenantId, channel: { in: ["linkedin", "whatsapp"] }, ...actorFilter },
    orderBy: { lastMessageAt: "desc" },
  })
  const relations = await loadConversationRelations(client, tenantId, rows)
  const [evidenceBySender, linkedLeads] = await Promise.all([
    loadEvidenceBatch(client, tenantId, rows),
    loadConversationLeads(client, tenantId, rows),
  ])
  const linkedIdentities = await loadLeadIdentitiesBatch(client, tenantId, linkedLeads)
  const result: LiveConversationRecord[] = []
  for (const row of rows) {
    const messages = relations.messagesByConversation.get(row.id) ?? []
    const context = evidenceBySender.get(normalizeIdentityEmail(row.customerHandle)) ?? { evidence: [] }
    const linkedLead = row.leadId ? linkedLeads.get(row.leadId) ?? null : null
    const linkedIdentity = linkedLead
      ? linkedIdentities.get(leadIdentityKey(linkedLead.companyId, linkedLead.contactId)) ?? null
      : null
    const customerName = normalizedIdentityText(linkedIdentity?.contact?.fullName)
      ?? normalizedIdentityText(context.contact?.fullName)
      ?? normalizedIdentityText(row.customerName)
    const customerCompany = normalizedIdentityText(linkedIdentity?.company?.name)
      ?? normalizedIdentityText(context.company?.name)
      ?? normalizedIdentityText(row.customerCompany)
    result.push({
      id: row.id,
      externalThreadId: row.externalThreadId,
      channel: row.channel === "whatsapp" ? "whatsapp" : "linkedin",
      status: row.status,
      channelAccountId: row.channelAccountId,
      ownerUserId: row.ownerUserId,
      canReply: typeof actor === "string" || actor.role === "sales",
      subject: row.subject,
      customerName: customerName ?? "",
      customerCompany,
      customerHandle: row.customerHandle,
      intent: inboxIntent(row.intent),
      language: row.language,
      preview: row.preview,
      unread: messages.filter((message) => message.direction === "incoming" && !message.readAt).length,
      aiNote: row.aiNote,
      confidence: row.classificationConfidence,
      salesCategory: "customer_buyer",
      salesClassificationConfidence: row.salesCategoryConfidence,
      leadId: linkedLead?.id ?? null,
      lastMessageAt: row.lastMessageAt.toISOString(),
      draft: readDraft(row.aiDraft),
      messages: messages.map((message) => ({
        id: message.id,
        direction: message.direction === "outgoing" ? "outgoing" : "incoming",
        text: message.originalText,
        status: message.status,
        createdAt: (message.receivedAt ?? message.sentAt ?? message.createdAt).toISOString(),
        translatedText: message.translatedText,
        translatedLanguage: message.translatedLanguage,
        translatedAt: message.translatedAt?.toISOString() ?? null,
        ...((relations.attachmentsByMessage.get(message.id) ?? [])[0] ? {
          attachment: {
            name: (relations.attachmentsByMessage.get(message.id) ?? [])[0]!.fileName,
            mimeType: (relations.attachmentsByMessage.get(message.id) ?? [])[0]!.mimeType,
            size: (relations.attachmentsByMessage.get(message.id) ?? [])[0]!.size,
            url: `/api/v1/attachments/${encodeURIComponent((relations.attachmentsByMessage.get(message.id) ?? [])[0]!.id)}/content`,
          },
        } : {}),
        attachments: (relations.attachmentsByMessage.get(message.id) ?? []).map((attachment) => ({
          name: attachment.fileName,
          mimeType: attachment.mimeType,
          size: attachment.size,
          url: `/api/v1/attachments/${encodeURIComponent(attachment.id)}/content`,
        })),
      })),
      ...(linkedIdentity?.contact || context.contact ? {
        customer: {
          company: customerCompany,
          country: linkedIdentity?.company?.country ?? context.company?.country ?? "",
          city: linkedIdentity?.company?.city ?? context.company?.city ?? "",
          contactName: customerName ?? "",
          contactTitle: linkedIdentity?.contact?.title ?? context.contact?.title ?? "",
          stage: linkedLead?.stage ?? context.lead?.stage ?? "new",
          scores: linkedLead?.scores ?? context.lead?.scores ?? {},
        },
      } : {}),
    })
  }
  return result
}

function nonEmailConversationWhere(
  actor: RequestActor | string,
  legacyActor?: RequestActor,
): Prisma.ConversationWhereInput {
  if (typeof actor === "string" || actor.role === "admin") return {}
  return {
    OR: [
      { ownerUserId: actor.userId },
      ...(legacyActor?.tenantId === actor.tenantId && legacyActor.userId === actor.userId
        ? [{ ownerUserId: null }]
        : []),
    ],
  }
}

async function loadConversationRelations(
  client: PrismaClient,
  tenantId: string,
  rows: ReadonlyArray<{ id: string }>,
): Promise<BatchedConversationRelations> {
  const conversationIds = rows.map((row) => row.id)
  if (!conversationIds.length) {
    return {
      messagesByConversation: new Map(),
      attachmentsByMessage: new Map(),
    }
  }

  const messages = await client.message.findMany({
    where: { tenantId, conversationId: { in: conversationIds } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      conversationId: true,
      direction: true,
      originalText: true,
      status: true,
      readAt: true,
      createdAt: true,
      receivedAt: true,
      sentAt: true,
      translatedText: true,
      translatedLanguage: true,
      translatedAt: true,
    },
  })
  const messagesByConversation = new Map<string, LiveConversationMessageRow[]>()
  for (const message of messages) {
    const items = messagesByConversation.get(message.conversationId) ?? []
    items.push(message)
    messagesByConversation.set(message.conversationId, items)
  }

  const messageIds = messages.map((message) => message.id)
  if (!messageIds.length) {
    return { messagesByConversation, attachmentsByMessage: new Map() }
  }
  const attachments = await client.attachment.findMany({
    where: { messageId: { in: messageIds } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      messageId: true,
      fileName: true,
      mimeType: true,
      size: true,
      createdAt: true,
    },
  })
  const attachmentsByMessage = new Map<string, LiveConversationAttachmentRow[]>()
  for (const attachment of attachments) {
    const items = attachmentsByMessage.get(attachment.messageId) ?? []
    items.push(attachment)
    attachmentsByMessage.set(attachment.messageId, items)
  }
  return { messagesByConversation, attachmentsByMessage }
}

async function loadConversationLeads(
  client: PrismaClient,
  tenantId: string,
  rows: ReadonlyArray<{ leadId: string | null }>,
): Promise<Map<string, LiveConversationLeadRow>> {
  const leadIds = [...new Set(rows.flatMap((row) => row.leadId ? [row.leadId] : []))]
  if (!leadIds.length) return new Map()
  const leads = await client.lead.findMany({
    where: { tenantId, id: { in: leadIds } },
    select: {
      id: true,
      companyId: true,
      contactId: true,
      currentCredibilityScore: true,
      currentMaturityScore: true,
      currentPriorityScore: true,
      stage: true,
      verificationStatus: true,
      conversionProbability: true,
      conversionState: true,
      scoreUpdatedAt: true,
      scores: true,
    },
  })
  return new Map(leads.map((lead) => [lead.id, lead]))
}

function leadIdentityKey(companyId: string, contactId: string | null): string {
  return JSON.stringify([companyId, contactId])
}

async function loadLeadIdentitiesBatch(
  client: PrismaClient,
  tenantId: string,
  leads: ReadonlyMap<string, LiveConversationLeadRow>,
): Promise<Map<string, LiveConversationIdentity>> {
  const uniqueLeads = [...new Map(
    [...leads.values()].map((lead) => [leadIdentityKey(lead.companyId, lead.contactId), lead]),
  ).values()]
  if (!uniqueLeads.length) return new Map()
  const companyIds = [...new Set(uniqueLeads.map((lead) => lead.companyId))]
  const contactIds = [...new Set(uniqueLeads.flatMap((lead) => lead.contactId ? [lead.contactId] : []))]
  const [companies, contacts] = await Promise.all([
    client.company.findMany({
      where: { tenantId, id: { in: companyIds } },
      select: { id: true, name: true, country: true, city: true },
    }),
    contactIds.length
      ? client.contact.findMany({
          where: { tenantId, id: { in: contactIds } },
          select: { id: true, companyId: true, fullName: true, title: true },
        })
      : Promise.resolve([]),
  ])
  const companyById = new Map(companies.map((company) => [company.id, company]))
  const contactById = new Map(contacts.map((contact) => [contact.id, contact]))
  return new Map(uniqueLeads.map((lead) => {
    const contact = contactById.get(lead.contactId ?? "")
    return [leadIdentityKey(lead.companyId, lead.contactId), {
      company: companyById.get(lead.companyId) ?? null,
      contact: contact?.companyId === lead.companyId ? contact : null,
    }]
  }))
}

async function loadEvidenceBatch(
  client: PrismaClient,
  tenantId: string,
  rows: ReadonlyArray<{ customerHandle: string }>,
): Promise<Map<string, ConversationEvidenceContext>> {
  const senders = [...new Set(rows.map((row) => normalizeIdentityEmail(row.customerHandle)).filter(Boolean))]
  if (!senders.length) return new Map()

  const contacts = (await client.contact.findMany({
    where: { tenantId, email: { not: null } },
    orderBy: { id: "asc" },
    select: { id: true, companyId: true, fullName: true, title: true, email: true },
  }))
  const contactsBySender = new Map<string, typeof contacts>()
  for (const sender of senders) {
    contactsBySender.set(
      sender,
      contacts.filter((contact) => normalizeIdentityEmail(contact.email ?? "") === sender),
    )
  }
  const matchedContacts = senders
    .map((sender) => contactsBySender.get(sender) ?? [])
    .filter((matches) => matches.length === 1)
    .map((matches) => matches[0]!)
  if (!matchedContacts.length) return new Map(senders.map((sender) => [sender, { evidence: [] }]))

  const companyIds = [...new Set(matchedContacts.map((contact) => contact.companyId))]
  const contactIds = matchedContacts.map((contact) => contact.id)
  const [companies, leads] = await Promise.all([
    client.company.findMany({
      where: { tenantId, id: { in: companyIds } },
      select: { id: true, name: true, country: true, city: true },
    }),
    client.lead.findMany({
      where: { tenantId, contactId: { in: contactIds } },
      orderBy: { id: "asc" },
      select: { id: true, companyId: true, contactId: true, stage: true, scores: true },
    }),
  ])
  const companyById = new Map(companies.map((company) => [company.id, company]))
  const leadsByContact = new Map<string, typeof leads>()
  for (const lead of leads) {
    if (!lead.contactId) continue
    const items = leadsByContact.get(lead.contactId) ?? []
    items.push(lead)
    leadsByContact.set(lead.contactId, items)
  }
  const validContacts = matchedContacts.flatMap((contact) => {
    const company = companyById.get(contact.companyId)
    const contactLeads = leadsByContact.get(contact.id) ?? []
    const lead = contactLeads.length === 1 ? contactLeads[0]! : undefined
    return company && contactLeads.length <= 1 && (!lead || lead.companyId === contact.companyId)
      ? [{ contact, company, lead }]
      : []
  })
  if (!validContacts.length) return new Map(senders.map((sender) => [sender, { evidence: [] }]))

  const evidence = await client.leadEvidence.findMany({
    where: {
      tenantId,
      OR: [
        { contactId: { in: validContacts.map(({ contact }) => contact.id) } },
        { companyId: { in: [...new Set(validContacts.map(({ company }) => company.id))] } },
        ...validContacts.flatMap(({ lead }) => lead ? [{ leadId: lead.id }] : []),
      ],
    },
    orderBy: [{ confidence: "desc" }, { capturedAt: "desc" }],
    select: { contactId: true, companyId: true, leadId: true, claim: true, confidence: true, providerId: true },
  })
  const result = new Map<string, ConversationEvidenceContext>()
  for (const sender of senders) {
    const contact = contactsBySender.get(sender)?.[0]
    const valid = validContacts.find((candidate) => candidate.contact.id === contact?.id)
    if (!valid) {
      result.set(sender, { evidence: [] })
      continue
    }
    const matchingEvidence = evidence
      .filter((item) => item.contactId === valid.contact.id
        || item.companyId === valid.company.id
        || (valid.lead ? item.leadId === valid.lead.id : false))
      .slice(0, 12)
    result.set(sender, {
      contact: {
        id: valid.contact.id,
        fullName: valid.contact.fullName,
        title: valid.contact.title ?? "",
        email: valid.contact.email ?? sender,
      },
      company: {
        id: valid.company.id,
        name: valid.company.name,
        country: valid.company.country ?? "",
        city: valid.company.city ?? "",
      },
      ...(valid.lead ? { lead: { id: valid.lead.id, stage: valid.lead.stage, scores: valid.lead.scores } } : {}),
      evidence: matchingEvidence.map((item) => ({
        claim: item.claim,
        confidence: item.confidence,
        providerId: item.providerId,
      })),
    })
  }
  return result
}

function averageFirstResponseMinutes(
  messages: ReadonlyArray<{
    conversationId: string
    direction: string
    createdAt: Date
    receivedAt: Date | null
    sentAt: Date | null
  }>,
): number | null {
  const responseMinutes: number[] = []
  let currentConversationId: string | null = null
  let firstIncomingAt: number | null = null
  let hasResponseForConversation = false
  for (const message of messages) {
    if (message.conversationId !== currentConversationId) {
      currentConversationId = message.conversationId
      firstIncomingAt = null
      hasResponseForConversation = false
    }
    const timestamp = (message.direction === "incoming" ? message.receivedAt : message.sentAt)?.getTime()
      ?? message.createdAt.getTime()
    if (message.direction === "incoming" && firstIncomingAt === null && !hasResponseForConversation) {
      firstIncomingAt = timestamp
    } else if (message.direction === "outgoing" && firstIncomingAt !== null && timestamp >= firstIncomingAt) {
      responseMinutes.push((timestamp - firstIncomingAt) / 60_000)
      firstIncomingAt = null
      hasResponseForConversation = true
    }
  }
  if (!responseMinutes.length) return null
  const average = responseMinutes.reduce((sum, value) => sum + value, 0) / responseMinutes.length
  return Math.round(average * 10) / 10
}

async function findInboundConversation(
  client: PrismaClient,
  tenantId: string,
  message: ParsedInboundEmail,
  channelAccountId?: string,
): Promise<{ id: string } | null> {
  const headerCandidates = orderedThreadCandidates(message)
  if (headerCandidates.length) {
    const parent = await client.message.findFirst({
      where: {
        tenantId,
        ...(channelAccountId ? { channelAccountId } : {}),
        OR: [
          { rfcMessageId: { in: headerCandidates } },
          { providerMessageId: { in: headerCandidates } },
        ],
      },
      select: { conversationId: true },
      orderBy: { createdAt: "desc" },
    })
    if (parent) return { id: parent.conversationId }
  }

  const candidates = await client.conversation.findMany({
    where: {
      tenantId,
      channel: "email",
      ...(channelAccountId ? { channelAccountId } : {}),
      customerHandle: message.fromAddress,
      status: { in: ["open", "waiting"] },
    },
    select: { id: true, subject: true },
    orderBy: { lastMessageAt: "desc" },
  })
  const fallback = candidates.find((candidate) =>
    normalizeEmailSubject(candidate.subject) === message.normalizedSubject)
  return fallback ? { id: fallback.id } : null
}

async function hasVerifiedOutboundParent(
  client: PrismaClient,
  tenantId: string,
  message: ParsedInboundEmail,
): Promise<boolean> {
  const headerCandidates = orderedThreadCandidates(message)
  if (!headerCandidates.length) return false
  const parent = await client.message.findFirst({
    where: {
      tenantId,
      channel: "email",
      direction: "outgoing",
      OR: [
        { rfcMessageId: { in: headerCandidates } },
        { providerMessageId: { in: headerCandidates } },
      ],
    },
    select: { id: true },
  })
  return Boolean(parent)
}

async function hasCampaignRecipientLink(
  client: PrismaClient,
  tenantId: string,
  campaignId: string,
  exactContacts: readonly ContactIdentityMatch[],
): Promise<{ campaignId: string; leadId: string } | null> {
  const leadIds = [...new Set(exactContacts.flatMap((contact) => contact.leadIds))]
  return campaignRecipientLink(client, tenantId, campaignId, leadIds)
}

async function campaignRecipientLink(
  client: PrismaClient,
  tenantId: string,
  campaignId: string,
  leadIds: readonly string[],
): Promise<{ campaignId: string; leadId: string } | null> {
  if (!leadIds.length) return null
  const candidateLeadIds = [...leadIds]
  const campaign = await client.campaign.findFirst({
    where: { tenantId, id: campaignId },
    select: { id: true },
  })
  if (!campaign) return null
  const [audience, sendJob] = await Promise.all([
    client.campaignAudience.findFirst({
      where: { tenantId, campaignId, leadId: { in: candidateLeadIds } },
      select: { leadId: true },
      orderBy: { leadId: "asc" },
    }),
    client.sendJob.findFirst({
      where: { tenantId, campaignId, leadId: { in: candidateLeadIds } },
      select: { leadId: true },
      orderBy: { leadId: "asc" },
    }),
  ])
  const leadId = audience?.leadId ?? sendJob?.leadId
  return leadId ? { campaignId, leadId } : null
}

function normalizedEmailDomain(value: string): string {
  const normalized = normalizeIdentityEmail(value)
  const separator = normalized.lastIndexOf("@")
  return separator > 0 && separator < normalized.length - 1
    ? normalized.slice(separator + 1)
    : ""
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}

function aiDraftClaimToken(claimedAt: Date, previousStatus: string): string {
  return `${AI_DRAFT_CLAIM_PREFIX}${claimedAt.getTime()}/${encodeURIComponent(previousStatus)}/${randomUUID()}`
}

function parseAiDraftClaim(status: string): { claimedAtMs: number; previousStatus: string } | null {
  if (!status.startsWith(AI_DRAFT_CLAIM_PREFIX)) return null
  const remainder = status.slice(AI_DRAFT_CLAIM_PREFIX.length)
  const firstSlash = remainder.indexOf("/")
  const secondSlash = remainder.indexOf("/", firstSlash + 1)
  if (firstSlash <= 0 || secondSlash <= firstSlash + 1) return null
  const claimedAtMs = Number(remainder.slice(0, firstSlash))
  if (!Number.isFinite(claimedAtMs)) return null
  try {
    return {
      claimedAtMs,
      previousStatus: decodeURIComponent(remainder.slice(firstSlash + 1, secondSlash)),
    }
  } catch {
    return null
  }
}

function uniqueSortedUids(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => {
    const leftValue = BigInt(left || "0")
    const rightValue = BigInt(right || "0")
    return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0
  })
}

function maxMailboxUid(left: string, right: string): string {
  return BigInt(left || "0") >= BigInt(right || "0") ? left : right
}

function inboundThreadId(accountId: string, message: ParsedInboundEmail): string {
  return `imap:${accountId}:${message.uidValidity}:${message.uid}`
}

function preview(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 160)
}

function domainCompany(address: string): string {
  return address.split("@")[1] ?? "未知公司"
}

interface StoredInboundClassification {
  emailIngestId: string
  decisionId: string
  category: SalesMailCategory
  confidence: number
  route: "accepted" | "uncertain"
  restored: boolean
}

function classificationFields(classification: StoredInboundClassification | undefined) {
  if (!classification) return {}
  return {
    emailIngestId: classification.emailIngestId,
    classificationDecisionId: classification.decisionId,
    salesCategory: classification.category,
    salesCategoryConfidence: classification.confidence,
    leadLinkStatus: classification.route === "uncertain" ? "unlinked" : undefined,
  }
}

function storedSalesCategory(value: string): SalesMailCategory {
  return SALES_MAIL_CATEGORIES.includes(value as SalesMailCategory) ? value as SalesMailCategory : "uncertain"
}

function visibleSalesCategory(
  value: string | null,
): "customer_buyer" | "qualified_prospect" | "uncertain" | null {
  if (value === null) return "uncertain"
  return value === "customer_buyer" || value === "qualified_prospect" || value === "uncertain"
    ? value
    : null
}

async function expireUnrecoverableRestores(
  transaction: Prisma.TransactionClient,
  input: Parameters<InboundEmailRepository["commitSyncProgress"]>[0],
  uidValidity: string,
): Promise<void> {
  const retryUids = uniqueSortedUids(input.unrecoverableRetryUids ?? [])
  if (!retryUids.length) return
  const ingests = await transaction.emailIngest.findMany({
    where: {
      tenantId: input.tenantId,
      channelAccountId: input.channelAccountId,
      mailboxName: input.mailboxName,
      uidValidity,
      mailboxUid: { in: retryUids },
      sourceState: "restore_pending",
    },
    select: {
      id: true,
      decisions: {
        select: { id: true, conversations: { select: { id: true }, take: 1 } },
      },
    },
  })
  if (!ingests.length) return
  const ingestIds = ingests.map((ingest) => ingest.id)
  const unlinkedDecisionIds = ingests.flatMap((ingest) =>
    ingest.decisions
      .filter((decision) => decision.conversations.length === 0)
      .map((decision) => decision.id))
  await transaction.emailClassificationOverride.deleteMany({
    where: { tenantId: input.tenantId, emailIngestId: { in: ingestIds } },
  })
  if (unlinkedDecisionIds.length) {
    await transaction.emailClassificationDecision.deleteMany({
      where: { tenantId: input.tenantId, id: { in: unlinkedDecisionIds } },
    })
  }
  await transaction.emailIngest.updateMany({
    where: { tenantId: input.tenantId, id: { in: ingestIds }, sourceState: "restore_pending" },
    data: {
      senderAddress: "",
      senderName: "",
      subject: "",
      receivedAt: null,
      sourceState: "expired",
    },
  })
}

async function loadEvidence(
  client: PrismaClient,
  tenantId: string,
  sender: string,
): Promise<ConversationEvidenceContext> {
  const normalizedSender = normalizeIdentityEmail(sender)
  if (!normalizedSender) return { evidence: [] }
  const contacts = (await client.contact.findMany({
    where: { tenantId, email: { not: null } },
    orderBy: { id: "asc" },
  })).filter((contact) => normalizeIdentityEmail(contact.email ?? "") === normalizedSender)
  if (contacts.length !== 1) return { evidence: [] }
  const contact = contacts[0]
  const [companies, leads] = await Promise.all([
    client.company.findMany({ where: { tenantId, id: contact.companyId } }),
    client.lead.findMany({
      where: { tenantId, contactId: contact.id },
      orderBy: { id: "asc" },
    }),
  ])
  if (
    companies.length !== 1
    || leads.length > 1
    || (leads.length === 1 && leads[0].companyId !== contact.companyId)
  ) return { evidence: [] }
  const company = companies[0]
  const lead = leads[0]
  const evidence = await client.leadEvidence.findMany({
    where: {
      tenantId,
      OR: [
        { contactId: contact.id },
        { companyId: contact.companyId },
        ...(lead ? [{ leadId: lead.id }] : []),
      ],
    },
    orderBy: [{ confidence: "desc" }, { capturedAt: "desc" }],
    take: 12,
  })
  return {
    contact: {
      id: contact.id,
      fullName: contact.fullName,
      title: contact.title ?? "",
      email: contact.email ?? sender,
    },
    ...(company ? {
      company: {
        id: company.id,
        name: company.name,
        country: company.country ?? "",
        city: company.city ?? "",
      },
    } : {}),
    ...(lead ? { lead: { id: lead.id, stage: lead.stage, scores: lead.scores } } : {}),
    evidence: evidence.map((item) => ({
      claim: item.claim,
      confidence: item.confidence,
      providerId: item.providerId,
    })),
  }
}

function normalizedIdentityText(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? ""
  return normalized && normalized !== "待补全联系人" ? normalized : null
}

function inboxIntent(value: string): InboxIntent {
  return (["询盘", "要资料", "约会议", "砍价", "一般沟通", "投诉"] as const).includes(value as InboxIntent)
    ? value as InboxIntent
    : "一般沟通"
}

function readDraft(value: unknown): LiveConversationRecord["draft"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const paragraphs = stringArray(record.paragraphs)
  if (!paragraphs.length) return null
  const evidence = Array.isArray(record.evidence)
    ? record.evidence.flatMap((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return []
        const entry = item as Record<string, unknown>
        if (typeof entry.claim !== "string" || typeof entry.confidence !== "number" || typeof entry.providerId !== "string") return []
        return [{ claim: entry.claim, confidence: entry.confidence, providerId: entry.providerId }]
      })
    : []
  return { paragraphs, evidence }
}
