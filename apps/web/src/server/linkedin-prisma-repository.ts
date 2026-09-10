import { prisma } from "./db"
import type { PrismaClient } from "@prisma/client"
import { todayKey, type ChannelAccountRecord } from "./email-service"
import { AccountProviderConflictError, type LinkedInOutreachItem, type LinkedInRepository } from "./linkedin-api"
import type { ContactRecord } from "./search-leads-api"

const LINKEDIN_PROVIDER_ID = "linkedin"
const OUTREACH_STATUSES = ["pending-approval", "sent", "rejected"] as const
const OUTREACH_KINDS = ["invite", "message"] as const

/** Normalize a LinkedIn profile URL for exact-match lookups (trailing slash + case). */
export function normalizeLinkedInUrl(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase()
}

export function createPrismaLinkedInRepository(client: PrismaClient = prisma): LinkedInRepository {
  return {
    async getAccount(tenantId) {
      const row = await client.channelAccount.findFirst({
        where: { tenantId, provider: LINKEDIN_PROVIDER_ID },
      })
      return row ? toChannelAccountRecord(row) : null
    },
    async saveAccount(tenantId, input) {
      const existing = await client.channelAccount.findFirst({
        where: { tenantId, email: input.email },
      })
      if (existing && existing.provider !== LINKEDIN_PROVIDER_ID) {
        throw new AccountProviderConflictError("该邮箱已用于邮件发信通道，请使用其他 LinkedIn 登录邮箱。")
      }
      const row = existing
        ? await client.channelAccount.update({
            where: { id: existing.id },
            data: {
              displayName: input.email,
              status: "connected",
              encryptedSecret: input.encryptedSecret,
              dailyLimit: input.dailyLimit,
              lastError: null,
              lastTestAt: new Date(),
            },
          })
        : await client.channelAccount.create({
            data: {
              tenantId,
              provider: LINKEDIN_PROVIDER_ID,
              email: input.email,
              displayName: input.email,
              status: "connected",
              authMode: "password",
              username: input.email,
              encryptedSecret: input.encryptedSecret,
              dailyLimit: input.dailyLimit,
              replySyncEnabled: true,
              timezone: "Asia/Shanghai",
              lastError: null,
              lastTestAt: new Date(),
            },
          })
      return toChannelAccountRecord(row)
    },
    async updateAccountStatus(tenantId, accountId, status, lastError) {
      await client.channelAccount.updateMany({
        where: { tenantId, id: accountId, provider: LINKEDIN_PROVIDER_ID },
        data: { status, lastError },
      })
    },
    async deleteAccount(tenantId, accountId) {
      await client.channelAccount.deleteMany({
        where: { tenantId, id: accountId, provider: LINKEDIN_PROVIDER_ID },
      })
    },
    async incrementSentToday(tenantId, accountId, sentAt, count) {
      const account = await client.channelAccount.findFirst({
        where: { tenantId, id: accountId, provider: LINKEDIN_PROVIDER_ID },
      })
      if (!account) return
      const day = todayKey(sentAt)
      await client.channelAccount.update({
        where: { id: account.id },
        data: {
          sentTodayDate: day,
          sentToday: account.sentTodayDate === day ? account.sentToday + count : count,
          lastSentAt: sentAt,
        },
      })
    },
    async findContactByLinkedInUrl(linkedinUrl) {
      const trimmed = linkedinUrl.trim()
      if (!trimmed) return null
      const normalized = normalizeLinkedInUrl(trimmed)
      const row = await client.contact.findFirst({
        where: {
          OR: [
            { linkedinUrl: normalized },
            { linkedinUrl: trimmed },
          ],
        },
      })
      return row ? toContactRecord(row) : null
    },
    async updateContactEnrichment(contactId, input) {
      const existing = await client.contact.findUnique({ where: { id: contactId } })
      if (!existing) return null
      const row = await client.contact.update({
        where: { id: contactId },
        data: {
          ...(input.fullName ? { fullName: input.fullName } : {}),
          ...(input.title ? { title: input.title } : {}),
        },
      })
      return toContactRecord(row)
    },
    async upsertLinkedInConversation(input) {
      const channelAccountId = input.channelAccountId ?? ""
      const row = await client.conversation.upsert({
        where: {
          tenantId_channel_channelAccountId_externalThreadId: {
            tenantId: input.tenantId,
            channel: LINKEDIN_PROVIDER_ID,
            channelAccountId,
            externalThreadId: input.externalThreadId,
          },
        },
        create: {
          tenantId: input.tenantId,
          channel: LINKEDIN_PROVIDER_ID,
          channelAccountId,
          externalThreadId: input.externalThreadId,
          customerName: input.customerName,
          customerHandle: input.customerHandle,
          subject: input.subject,
          preview: input.preview,
          lastMessageAt: input.lastMessageAt,
        },
        update: {
          customerName: input.customerName,
          customerHandle: input.customerHandle,
          subject: input.subject,
          preview: input.preview,
          lastMessageAt: input.lastMessageAt,
        },
      })
      return { id: row.id }
    },
    async insertLinkedInMessageIfNew(input) {
      if (input.providerMessageId) {
        const existing = await client.message.findFirst({
          where: { tenantId: input.tenantId, channel: LINKEDIN_PROVIDER_ID, providerMessageId: input.providerMessageId },
        })
        if (existing) return null
      }
      const row = await client.message.create({
        data: {
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          channelAccountId: input.channelAccountId ?? null,
          channel: LINKEDIN_PROVIDER_ID,
          direction: input.direction,
          fromName: input.fromName,
          toHandle: input.toHandle,
          originalText: input.text,
          providerMessageId: input.providerMessageId,
          status: input.direction === "incoming" ? "received" : "sent",
          sentAt: input.direction === "outgoing" ? input.sentAt : null,
          receivedAt: input.direction === "incoming" ? input.sentAt : null,
        },
      })
      return row.id
    },
    async insertLinkedInAttachments(input) {
      if (!input.attachments.length) return 0
      // Dedupe: a re-sync must never duplicate attachment rows for a message.
      const existing = await client.attachment.count({ where: { messageId: input.messageId } })
      if (existing > 0) return 0
      await client.attachment.createMany({
        data: input.attachments.map((attachment) => ({
          tenantId: input.tenantId,
          messageId: input.messageId,
          fileName: attachment.fileName,
          mimeType: attachment.mimeType,
          size: attachment.size,
          storagePath: attachment.storagePath,
        })),
      })
      return input.attachments.length
    },
    async createOutreach(input) {
      const channelAccountId = input.channelAccountId ?? ""
      const conversation = await client.conversation.upsert({
        where: {
          tenantId_channel_channelAccountId_externalThreadId: {
            tenantId: input.tenantId,
            channel: LINKEDIN_PROVIDER_ID,
            channelAccountId,
            externalThreadId: `outreach:${input.profileRef}`,
          },
        },
        create: {
          tenantId: input.tenantId,
          channel: LINKEDIN_PROVIDER_ID,
          channelAccountId,
          externalThreadId: `outreach:${input.profileRef}`,
          customerName: input.contactName,
          customerHandle: input.profileRef,
          subject: input.kind,
          preview: input.text.slice(0, 80),
          lastMessageAt: input.createdAt,
        },
        update: {
          customerName: input.contactName,
          customerHandle: input.profileRef,
          subject: input.kind,
          preview: input.text.slice(0, 80),
          lastMessageAt: input.createdAt,
        },
      })
      const row = await client.message.create({
        data: {
          tenantId: input.tenantId,
          conversationId: conversation.id,
          channelAccountId: input.channelAccountId ?? null,
          channel: LINKEDIN_PROVIDER_ID,
          direction: "outgoing",
          toHandle: input.profileRef,
          originalText: input.text,
          status: "pending-approval",
          createdAt: input.createdAt,
        },
      })
      return toOutreachItem(row, conversation)
    },
    async listOutreach(tenantId) {
      const conversations = await client.conversation.findMany({
        where: { tenantId, channel: LINKEDIN_PROVIDER_ID, subject: { in: [...OUTREACH_KINDS] } },
      })
      const byId = new Map(conversations.map((row) => [row.id, row]))
      const rows = await client.message.findMany({
        where: {
          tenantId,
          channel: LINKEDIN_PROVIDER_ID,
          direction: "outgoing",
          status: { in: [...OUTREACH_STATUSES] },
          conversationId: { in: [...byId.keys()] },
        },
        orderBy: { createdAt: "desc" },
      })
      return rows.map((row) => toOutreachItem(row, byId.get(row.conversationId)!))
    },
    async getOutreach(tenantId, id) {
      const row = await client.message.findFirst({
        where: { tenantId, id, channel: LINKEDIN_PROVIDER_ID, status: { in: [...OUTREACH_STATUSES] } },
      })
      if (!row) return null
      const conversation = await client.conversation.findFirst({
        where: { id: row.conversationId, tenantId, channel: LINKEDIN_PROVIDER_ID, subject: { in: [...OUTREACH_KINDS] } },
      })
      return conversation ? toOutreachItem(row, conversation) : null
    },
    async updateOutreachStatus(tenantId, id, status, sentAt) {
      await client.message.updateMany({
        where: { tenantId, id, channel: LINKEDIN_PROVIDER_ID },
        data: { status, ...(sentAt ? { sentAt } : {}) },
      })
    },
    async getConversationForReply(tenantId, conversationId) {
      const row = await client.conversation.findFirst({
        where: { id: conversationId, tenantId },
        select: { channel: true, customerHandle: true, customerName: true },
      })
      return row
    },
  }
}

type MessageRow = {
  id: string
  conversationId: string
  originalText: string
  status: string
  sentAt: Date | null
  createdAt: Date
}

type ConversationSnippet = {
  customerName: string
  customerHandle: string
  subject: string
}

function toOutreachItem(row: MessageRow, conversation: ConversationSnippet): LinkedInOutreachItem {
  return {
    id: row.id,
    conversationId: row.conversationId,
    contactName: conversation.customerName,
    profileRef: conversation.customerHandle,
    kind: conversation.subject === "invite" ? "invite" : "message",
    text: row.originalText,
    status: row.status as LinkedInOutreachItem["status"],
    createdAt: row.createdAt.toISOString(),
    ...(row.sentAt ? { sentAt: row.sentAt.toISOString() } : {}),
  }
}

type ContactRow = {
  id: string
  companyId: string
  fullName: string
  title: string | null
  email: string | null
  phone: string | null
  linkedinUrl: string | null
  verificationStatus: string
  sourceIds: unknown
  createdAt: Date
  updatedAt: Date
}

function toContactRecord(row: ContactRow): ContactRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    fullName: row.fullName,
    ...(row.title ? { title: row.title } : {}),
    ...(row.email ? { email: row.email } : {}),
    ...(row.phone ? { phone: row.phone } : {}),
    ...(row.linkedinUrl ? { linkedinUrl: row.linkedinUrl } : {}),
    verificationStatus: row.verificationStatus as ContactRecord["verificationStatus"],
    sourceIds: Array.isArray(row.sourceIds) ? row.sourceIds.filter((item): item is string => typeof item === "string") : [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function toChannelAccountRecord(row: {
  id: string
  tenantId: string
  ownerUserId: string | null
  provider: string
  email: string
  displayName: string
  status: string
  authMode: string
  smtpHost: string | null
  smtpPort: number | null
  imapHost: string | null
  imapPort: number | null
  security: string
  username: string
  encryptedSecret: string
  dailyLimit: number
  minDelayMinutes: number
  replySyncEnabled: boolean
  sentToday: number
  sentTodayDate: string
  lastSentAt: Date | null
  timezone: string
  lastError: string | null
  lastTestAt: Date | null
  createdAt: Date
  updatedAt: Date
}): ChannelAccountRecord {
  return row
}
