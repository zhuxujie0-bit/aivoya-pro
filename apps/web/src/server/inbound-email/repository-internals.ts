import { randomUUID } from "node:crypto"

import { Prisma, type PrismaClient } from "@prisma/client"

import type { ConversationEvidenceContext } from "../inbound-email-ai"
import type { InboxIntent, ParsedInboundEmail } from "../inbound-email-message"
import { SALES_MAIL_CATEGORIES, type SalesMailCategory } from "../email/sales-mail-types"
import { normalizeIdentityEmail } from "../crm/email-identity-resolution"
import type { createPrismaEmailClassificationRepository } from "../email/email-classification-prisma-repository"
import type { RequestActor } from "../request-actor"
import type { InboundEmailRepository, LiveConversationRecord } from "./repository-contracts"

/**
 * Shared dependencies threaded through the sync/intake and draft/conversation
 * method factories, replacing the closure variables that the original single
 * object literal captured over `client` and `_options`.
 */
export interface RepositoryDeps {
  client: PrismaClient
  classifications: ReturnType<typeof createPrismaEmailClassificationRepository>
  maxCleanupBatchesPerRun: number
  legacyActor?: RequestActor
}

export const AI_DRAFT_CLAIM_PREFIX = "draft-generating/v1/"
export const AI_DRAFT_CLAIM_LEASE_MS = 60_000
// Keep the inbox response bounded: the UI loads complete message histories and
// enrichment for every returned conversation, so an unbounded tenant query can
// otherwise make the endpoint grow linearly without a response-time ceiling.
export const LIVE_CONVERSATION_LIST_LIMIT = 200

export interface LiveConversationMessageRow {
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

export interface LiveConversationAttachmentRow {
  id: string
  messageId: string
  fileName: string
  mimeType: string
  size: number
  createdAt: Date
}

export interface LiveConversationLeadRow {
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

export interface LiveConversationIdentity {
  company: { name: string; country: string | null; city: string | null } | null
  contact: { fullName: string; title: string | null } | null
}

export interface BatchedConversationRelations {
  messagesByConversation: Map<string, LiveConversationMessageRow[]>
  attachmentsByMessage: Map<string, LiveConversationAttachmentRow[]>
}

export function normalizedEmailDomain(value: string): string {
  const normalized = normalizeIdentityEmail(value)
  const separator = normalized.lastIndexOf("@")
  return separator > 0 && separator < normalized.length - 1
    ? normalized.slice(separator + 1)
    : ""
}

export function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}

export function aiDraftClaimToken(claimedAt: Date, previousStatus: string): string {
  return `${AI_DRAFT_CLAIM_PREFIX}${claimedAt.getTime()}/${encodeURIComponent(previousStatus)}/${randomUUID()}`
}

export function parseAiDraftClaim(status: string): { claimedAtMs: number; previousStatus: string } | null {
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

export function uniqueSortedUids(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => {
    const leftValue = BigInt(left || "0")
    const rightValue = BigInt(right || "0")
    return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0
  })
}

export function maxMailboxUid(left: string, right: string): string {
  return BigInt(left || "0") >= BigInt(right || "0") ? left : right
}

export function inboundThreadId(accountId: string, message: ParsedInboundEmail): string {
  return `imap:${accountId}:${message.uidValidity}:${message.uid}`
}

export function preview(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 160)
}

export function domainCompany(address: string): string {
  return address.split("@")[1] ?? "未知公司"
}

export interface StoredInboundClassification {
  emailIngestId: string
  decisionId: string
  category: SalesMailCategory
  confidence: number
  route: "accepted" | "uncertain"
  restored: boolean
}

export function classificationFields(classification: StoredInboundClassification | undefined) {
  if (!classification) return {}
  return {
    emailIngestId: classification.emailIngestId,
    classificationDecisionId: classification.decisionId,
    salesCategory: classification.category,
    salesCategoryConfidence: classification.confidence,
    leadLinkStatus: classification.route === "uncertain" ? "unlinked" : undefined,
  }
}

export function storedSalesCategory(value: string): SalesMailCategory {
  return SALES_MAIL_CATEGORIES.includes(value as SalesMailCategory) ? value as SalesMailCategory : "uncertain"
}

export function visibleSalesCategory(
  value: string | null,
): "customer_buyer" | "qualified_prospect" | "uncertain" | null {
  if (value === null) return "uncertain"
  return value === "customer_buyer" || value === "qualified_prospect" || value === "uncertain"
    ? value
    : null
}

export async function expireUnrecoverableRestores(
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

export async function loadEvidence(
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

export function normalizedIdentityText(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? ""
  return normalized && normalized !== "待补全联系人" ? normalized : null
}

export function inboxIntent(value: string): InboxIntent {
  return (["询盘", "要资料", "约会议", "砍价", "一般沟通", "投诉"] as const).includes(value as InboxIntent)
    ? value as InboxIntent
    : "一般沟通"
}

export function readDraft(value: unknown): LiveConversationRecord["draft"] {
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
