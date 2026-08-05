import { prisma } from "./db"
import type { PrismaClient } from "@prisma/client"
import type {
  EmailRepository,
  RecordSendAttemptInput,
} from "./email-api"
import { todayKey, type ChannelAccountRecord } from "./email-service"
import { AccountProviderConflictError } from "./linkedin-api"

const IMMEDIATE_STEP_ID = "immediate-email"
const LINKEDIN_PROVIDER_ID = "linkedin"

export function createPrismaEmailRepository(client: PrismaClient = prisma): EmailRepository {
  return {
    async listChannelAccounts(tenantId) {
      const rows = await client.channelAccount.findMany({
        where: { tenantId, provider: { not: "linkedin" } },
        orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
      })
      return rows.map(toChannelAccountRecord)
    },
    async upsertChannelAccount(tenantId, input) {
      const existing = await client.channelAccount.findFirst({
        where: { tenantId, email: input.email },
      })
      if (existing && existing.provider === LINKEDIN_PROVIDER_ID) {
        throw new AccountProviderConflictError("该邮箱已用于 LinkedIn 触达通道，请使用其他邮箱。")
      }
      const row = await client.channelAccount.upsert({
        where: { tenantId_email: { tenantId, email: input.email } },
        create: {
          tenantId,
          provider: input.provider,
          email: input.email,
          displayName: input.displayName,
          status: "connected",
          authMode: input.authMode,
          smtpHost: input.smtpHost,
          smtpPort: input.smtpPort,
          imapHost: input.imapHost,
          imapPort: input.imapPort,
          security: input.security,
          username: input.username,
          encryptedSecret: input.encryptedSecret,
          dailyLimit: input.dailyLimit,
          minDelayMinutes: input.minDelayMinutes,
          replySyncEnabled: input.replySyncEnabled,
          timezone: "Asia/Shanghai",
          lastError: null,
          lastTestAt: input.lastTestAt,
        },
        update: {
          provider: input.provider,
          displayName: input.displayName,
          status: "connected",
          authMode: input.authMode,
          smtpHost: input.smtpHost,
          smtpPort: input.smtpPort,
          imapHost: input.imapHost,
          imapPort: input.imapPort,
          security: input.security,
          username: input.username,
          encryptedSecret: input.encryptedSecret,
          dailyLimit: input.dailyLimit,
          minDelayMinutes: input.minDelayMinutes,
          replySyncEnabled: input.replySyncEnabled,
          lastError: null,
          lastTestAt: input.lastTestAt,
        },
      })
      return toChannelAccountRecord(row)
    },
    async getConnectedChannelAccount(tenantId, requestedId) {
      const row = await client.channelAccount.findFirst({
        where: {
          tenantId,
          provider: { not: "linkedin" },
          ...(requestedId ? { id: requestedId } : {}),
          status: { in: ["connected", "warming"] },
        },
        orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
      })
      return row ? toChannelAccountRecord(row) : null
    },
    async updateChannelAccountTested(tenantId, accountId, testedAt) {
      await client.channelAccount.updateMany({
        where: { tenantId, id: accountId },
        data: { lastTestAt: testedAt, lastError: null },
      })
    },
    async incrementSentToday(tenantId, accountId, sentAt, count) {
      const account = await client.channelAccount.findFirst({ where: { tenantId, id: accountId } })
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
    async isSuppressed(tenantId, email) {
      const row = await client.suppressionEntry.findUnique({
        where: { tenantId_email: { tenantId, email: email.toLowerCase() } },
      })
      return Boolean(row)
    },
    async isDuplicateSend(tenantId, idempotencyKey) {
      const rows = await client.jobRun.findMany({
        where: {
          tenantId,
          kind: "email-send-idempotency",
        },
      })
      return rows.some((row) => {
        const payload = row.payload
        return Boolean(payload && typeof payload === "object" && !Array.isArray(payload) && (payload as Record<string, unknown>).key === idempotencyKey)
      })
    },
    async saveSendIdempotency(tenantId, idempotencyKey) {
      await client.jobRun.create({
        data: {
          tenantId,
          kind: "email-send-idempotency",
          payload: { key: idempotencyKey },
          status: "done",
        },
      })
    },
    async recordSendAttempt(input) {
      const sendJob = await upsertSendJob(client, input)
      await client.sendAttempt.create({
        data: {
          tenantId: input.tenantId,
          sendJobId: sendJob.id,
          channelAccountId: input.channelAccountId,
          providerMessageId: input.providerMessageId,
          status: input.status,
          error: input.error,
          attemptedAt: input.attemptedAt,
        },
      })
    },
    async recordOutboundMessage(input) {
      const existingConversation = input.conversationId
        ? await client.conversation.findFirst({ where: { tenantId: input.tenantId, id: input.conversationId } })
        : null
      const conversation = existingConversation
        ? await client.conversation.update({
            where: { id: existingConversation.id },
            data: {
              customerName: input.customerName,
              customerCompany: input.customerCompany,
              customerHandle: input.customerHandle,
              subject: input.subject,
              preview: input.originalText.replace(/\s+/g, " ").trim().slice(0, 160),
              status: "waiting",
              lastMessageAt: input.sentAt,
            },
          })
        : await client.conversation.upsert({
        where: {
          tenantId_channel_externalThreadId: {
            tenantId: input.tenantId,
            channel: "email",
            externalThreadId: input.externalThreadId,
          },
        },
        create: {
          tenantId: input.tenantId,
          leadId: input.leadId,
          campaignId: input.campaignId,
          channel: "email",
          externalThreadId: input.externalThreadId,
          customerName: input.customerName,
          customerCompany: input.customerCompany,
          customerHandle: input.customerHandle,
          subject: input.subject,
          status: "waiting",
          lastMessageAt: input.sentAt,
        },
        update: {
          customerName: input.customerName,
          customerCompany: input.customerCompany,
          customerHandle: input.customerHandle,
          subject: input.subject,
          status: "waiting",
          lastMessageAt: input.sentAt,
        },
          })
      await client.message.create({
        data: {
          tenantId: input.tenantId,
          conversationId: conversation.id,
          channelAccountId: input.channelAccountId,
          channel: "email",
          direction: "outgoing",
          fromName: "Aivoya",
          fromHandle: "",
          toHandle: input.customerHandle,
          originalText: input.originalText,
          providerMessageId: input.providerMessageId,
          rfcMessageId: input.providerMessageId,
          status: "sent",
          sentAt: input.sentAt,
        },
      })
      if (input.leadId) {
        await client.interactionEvent.create({
          data: {
            tenantId: input.tenantId,
            leadId: input.leadId,
            channel: "email",
            type: "sent",
            meta: {
              campaignId: input.campaignId,
              subject: input.subject,
              providerMessageId: input.providerMessageId,
            },
            createdAt: input.sentAt,
          },
        })
      }
    },
    async listMessages(tenantId) {
      const rows = await client.message.findMany({
        where: { tenantId },
        orderBy: { createdAt: "desc" },
      })
      return rows.map((row) => ({
        tenantId: row.tenantId,
        channelAccountId: row.channelAccountId ?? "",
        externalThreadId: "",
        customerName: "",
        customerCompany: "",
        customerHandle: row.toHandle,
        subject: "",
        originalText: row.originalText,
        providerMessageId: row.providerMessageId,
        sentAt: row.sentAt ?? row.createdAt,
      }))
    },
  }
}

async function upsertSendJob(client: PrismaClient, input: RecordSendAttemptInput) {
  return client.sendJob.upsert({
    where: {
      campaignId_leadId_stepId: {
        campaignId: input.campaignId,
        leadId: input.leadId,
        stepId: IMMEDIATE_STEP_ID,
      },
    },
    create: {
      tenantId: input.tenantId,
      campaignId: input.campaignId,
      leadId: input.leadId,
      stepId: IMMEDIATE_STEP_ID,
      status: input.status === "sent" ? "sent" : "failed",
      scheduledAt: input.attemptedAt,
      attempts: 1,
      lastError: input.error,
    },
    update: {
      status: input.status === "sent" ? "sent" : "failed",
      attempts: { increment: 1 },
      lastError: input.error,
    },
  })
}

function toChannelAccountRecord(row: {
  id: string
  tenantId: string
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
