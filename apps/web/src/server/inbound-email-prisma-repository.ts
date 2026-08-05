import type { PrismaClient } from "@prisma/client"

import { prisma as defaultPrisma } from "./db"
import type { ChannelAccountRecord } from "./email-service"
import type { ConversationEvidenceContext } from "./inbound-email-ai"
import {
  normalizeEmailSubject,
  orderedThreadCandidates,
  type InboxIntent,
  type ParsedInboundEmail,
} from "./inbound-email-message"

export interface EmailSyncStateRecord {
  tenantId: string
  channelAccountId: string
  mailboxName: "INBOX"
  uidValidity: string
  highestUid: string
  retryUids: string[]
  lastSuccessAt: Date | null
  lastError: string | null
}

export interface InboundEmailRepository {
  listSyncableAccounts(tenantId: string): Promise<ChannelAccountRecord[]>
  getSyncState(channelAccountId: string, mailboxName: "INBOX"): Promise<EmailSyncStateRecord | null>
  saveSyncState(state: EmailSyncStateRecord): Promise<void>
  hasMailboxMessage(identity: {
    channelAccountId: string
    mailboxName: string
    uidValidity: string
    uid: string
    rfcMessageId: string
  }): Promise<boolean>
  findConversationForInbound(tenantId: string, message: ParsedInboundEmail): Promise<{ id: string } | null>
  persistInboundMessage(input: {
    tenantId: string
    channelAccountId: string
    conversationId?: string
    message: ParsedInboundEmail
  }): Promise<{ conversationId: string; inserted: boolean }>
  loadConversationMessages(conversationId: string): Promise<Array<{ direction: "incoming" | "outgoing"; text: string }>>
  loadEvidenceForSender(tenantId: string, sender: string): Promise<ConversationEvidenceContext>
  saveAiDraft(input: {
    conversationId: string
    intent: InboxIntent
    confidence: number
    language: string
    aiNote: string
    paragraphs: string[]
    evidence: ConversationEvidenceContext["evidence"]
  }): Promise<void>
  listLiveConversations(tenantId: string): Promise<LiveConversationRecord[]>
  getConversationChannel(conversationId: string): Promise<string | null>
}

export interface LiveConversationRecord {
  id: string
  externalThreadId: string
  channel: string
  subject: string
  customerName: string
  customerCompany: string
  customerHandle: string
  intent: InboxIntent
  language: string
  preview: string
  unread: number
  aiNote: string
  confidence: number
  lastMessageAt: string
  draft: { paragraphs: string[]; evidence: ConversationEvidenceContext["evidence"] } | null
  messages: Array<{
    id: string
    direction: "incoming" | "outgoing"
    text: string
    createdAt: string
    attachment?: { name: string; size: number }
  }>
  customer?: {
    company: string
    country: string
    city: string
    contactName: string
    contactTitle: string
    stage: string
    scores: unknown
  }
}

export function createPrismaInboundEmailRepository(client: PrismaClient = defaultPrisma): InboundEmailRepository {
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

    async getSyncState(channelAccountId, mailboxName) {
      const row = await client.emailSyncState.findUnique({
        where: { channelAccountId_mailboxName: { channelAccountId, mailboxName } },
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
      }
    },

    async saveSyncState(state) {
      await client.emailSyncState.upsert({
        where: {
          channelAccountId_mailboxName: {
            channelAccountId: state.channelAccountId,
            mailboxName: state.mailboxName,
          },
        },
        create: {
          tenantId: state.tenantId,
          channelAccountId: state.channelAccountId,
          mailboxName: state.mailboxName,
          uidValidity: state.uidValidity,
          highestUid: state.highestUid,
          retryUids: state.retryUids,
          lastSuccessAt: state.lastSuccessAt,
          lastError: state.lastError,
        },
        update: {
          tenantId: state.tenantId,
          uidValidity: state.uidValidity,
          highestUid: state.highestUid,
          retryUids: state.retryUids,
          lastSuccessAt: state.lastSuccessAt,
          lastError: state.lastError,
        },
      })
    },

    async hasMailboxMessage(identity) {
      const row = await client.message.findFirst({
        where: {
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

    async findConversationForInbound(tenantId, message) {
      const headerCandidates = orderedThreadCandidates(message)
      if (headerCandidates.length) {
        const parent = await client.message.findFirst({
          where: {
            tenantId,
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
          customerHandle: message.fromAddress,
          status: { in: ["open", "waiting"] },
        },
        select: { id: true, subject: true },
        orderBy: { lastMessageAt: "desc" },
      })
      const fallback = candidates.find((candidate) =>
        normalizeEmailSubject(candidate.subject) === message.normalizedSubject)
      return fallback ? { id: fallback.id } : null
    },

    async persistInboundMessage(input) {
      const existing = await client.message.findFirst({
        where: {
          channelAccountId: input.channelAccountId,
          mailboxName: input.message.mailboxName,
          uidValidity: input.message.uidValidity,
          mailboxUid: input.message.uid,
        },
        select: { conversationId: true },
      })
      if (existing) return { conversationId: existing.conversationId, inserted: false }

      const conversation = input.conversationId
        ? await client.conversation.update({
            where: { id: input.conversationId },
            data: {
              customerName: input.message.fromName,
              customerHandle: input.message.fromAddress,
              subject: input.message.subject,
              preview: preview(input.message.text),
              status: "open",
              lastMessageAt: input.message.receivedAt,
            },
          })
        : await client.conversation.create({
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
            },
          })

      await client.$transaction(async (transaction) => {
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
      })

      return { conversationId: conversation.id, inserted: true }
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

    async saveAiDraft(input) {
      await client.conversation.update({
        where: { id: input.conversationId },
        data: {
          intent: input.intent,
          classificationConfidence: input.confidence,
          language: input.language,
          aiNote: input.aiNote,
          aiDraft: { paragraphs: input.paragraphs, evidence: input.evidence },
        },
      })
      const latestIncoming = await client.message.findFirst({
        where: { conversationId: input.conversationId, direction: "incoming" },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      })
      if (latestIncoming) {
        await client.message.update({ where: { id: latestIncoming.id }, data: { status: "draft-suggested" } })
      }
    },

    async listLiveConversations(tenantId) {
      const rows = await client.conversation.findMany({
        where: { tenantId, channel: { in: ["email", "linkedin"] } },
        orderBy: { lastMessageAt: "desc" },
      })
      const result: LiveConversationRecord[] = []
      for (const row of rows) {
        const messages = await client.message.findMany({
          where: {
            conversationId: row.id,
            // Pending or rejected outreach was never actually sent, so it
            // must not render in the thread as if it were.
            status: { notIn: ["pending-approval", "rejected"] },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        })
        const attachments = messages.length
          ? await client.attachment.findMany({ where: { messageId: { in: messages.map((message) => message.id) } } })
          : []
        const attachmentByMessage = new Map(attachments.map((attachment) => [attachment.messageId, attachment]))
        const context = await loadEvidence(client, tenantId, row.customerHandle)
        const draft = readDraft(row.aiDraft)
        result.push({
          id: row.id,
          externalThreadId: row.externalThreadId,
          channel: row.channel,
          subject: row.subject,
          customerName: row.customerName,
          customerCompany: context.company?.name ?? row.customerCompany,
          customerHandle: row.customerHandle,
          intent: inboxIntent(row.intent),
          language: row.language,
          preview: row.preview,
          unread: messages.filter((message) => message.direction === "incoming" && !message.readAt).length,
          aiNote: row.aiNote,
          confidence: row.classificationConfidence,
          lastMessageAt: row.lastMessageAt.toISOString(),
          draft,
          messages: messages.map((message) => ({
            id: message.id,
            direction: message.direction === "outgoing" ? "outgoing" : "incoming",
            text: message.originalText,
            createdAt: (message.receivedAt ?? message.sentAt ?? message.createdAt).toISOString(),
            ...(attachmentByMessage.get(message.id) ? {
              attachment: {
                name: attachmentByMessage.get(message.id)!.fileName,
                size: attachmentByMessage.get(message.id)!.size,
              },
            } : {}),
          })),
          ...(context.contact ? {
            customer: {
              company: context.company?.name ?? row.customerCompany,
              country: context.company?.country ?? "",
              city: context.company?.city ?? "",
              contactName: context.contact.fullName,
              contactTitle: context.contact.title,
              stage: context.lead?.stage ?? "new",
              scores: context.lead?.scores ?? {},
            },
          } : {}),
        })
      }
      return result
    },

    async getConversationChannel(conversationId) {
      const row = await client.conversation.findUnique({
        where: { id: conversationId },
        select: { channel: true },
      })
      return row?.channel ?? null
    },
  }
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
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

async function loadEvidence(
  client: PrismaClient,
  tenantId: string,
  sender: string,
): Promise<ConversationEvidenceContext> {
  const contact = await client.contact.findFirst({ where: { tenantId, email: sender.toLowerCase() } })
  if (!contact) return { evidence: [] }
  const [company, lead] = await Promise.all([
    client.company.findFirst({ where: { tenantId, id: contact.companyId } }),
    client.lead.findFirst({
      where: { tenantId, OR: [{ contactId: contact.id }, { companyId: contact.companyId }] },
      orderBy: { updatedAt: "desc" },
    }),
  ])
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
