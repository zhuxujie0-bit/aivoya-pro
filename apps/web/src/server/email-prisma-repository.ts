import { Prisma } from "@prisma/client"

import { prisma } from "./db"
import type { PrismaClient } from "@prisma/client"
import type {
  EmailSendIdempotencyState,
  EmailRepository,
  RecordSendAttemptInput,
} from "./email-api"
import { todayKey, type ChannelAccountRecord } from "./email-service"
import type { EmailErrorCode } from "./email-service"
import { AccountProviderConflictError } from "./linkedin-api"
import { createPrismaCampaignQueueRepository } from "./campaign-email-queue"

const IMMEDIATE_STEP_ID = "immediate-email"
const LINKEDIN_PROVIDER_ID = "linkedin"

export function createPrismaEmailRepository(client: PrismaClient = prisma): EmailRepository {
  return {
    campaignQueue: createPrismaCampaignQueueRepository(client),
    async listChannelAccounts(tenantId, ownerUserId) {
      try {
        const rows = await client.channelAccount.findMany({
          where: { tenantId, provider: { not: "linkedin" }, ...(ownerUserId != null ? { ownerUserId } : {}) },
          orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
        })
        return rows.map(toChannelAccountRecord)
      } catch (error) {
        // Resilience: if `ownerUserId` isn't readable at runtime (e.g. a prod schema/client/pool
        // mismatch where the column select fails), don't 503 the whole settings panel. Fall back to
        // selecting only the long-standing columns so the roster still loads. A member scope can't
        // be honored without the column, so return nothing for them (never leak other members'
        // accounts); admins get the full tenant list with owner shown as unassigned.
        console.error("[email] listChannelAccounts owner-aware query failed; falling back without ownerUserId", error)
        if (ownerUserId != null) return []
        const rows = await client.channelAccount.findMany({
          where: { tenantId, provider: { not: "linkedin" } },
          orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
          select: {
            id: true, tenantId: true, provider: true, email: true, displayName: true, status: true,
            authMode: true, smtpHost: true, smtpPort: true, imapHost: true, imapPort: true, security: true,
            username: true, encryptedSecret: true, dailyLimit: true, minDelayMinutes: true, replySyncEnabled: true,
            sentToday: true, sentTodayDate: true, lastSentAt: true, timezone: true, lastError: true,
            lastTestAt: true, createdAt: true, updatedAt: true,
          },
        })
        return rows.map((row) => toChannelAccountRecord({ ...row, ownerUserId: null }))
      }
    },
    async findChannelAccount(tenantId, email) {
      const row = await client.channelAccount.findFirst({
        where: { tenantId, email, provider: { not: "linkedin" } },
      })
      return row ? toChannelAccountRecord(row) : null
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
          ownerUserId: input.ownerUserId ?? null,
          provider: input.provider,
          email: input.email,
          displayName: input.displayName,
          status: input.status ?? "connected",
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
          lastError: input.lastError ?? null,
          lastTestAt: input.lastTestAt,
        },
        update: {
          // Keep the original owner unless this save carries one (stamp legacy null-owner rows).
          ...(input.ownerUserId ? { ownerUserId: input.ownerUserId } : {}),
          provider: input.provider,
          displayName: input.displayName,
          status: input.status ?? "connected",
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
          lastError: input.lastError ?? null,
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
        data: { status: "connected", lastTestAt: testedAt, lastError: null },
      })
    },
    async markChannelAccountError(tenantId, accountId, errorCode: EmailErrorCode) {
      await client.channelAccount.updateMany({
        where: { tenantId, id: accountId },
        data: { status: "error", lastError: errorCode },
      })
    },
    async incrementSentToday(tenantId, accountId, sentAt, count) {
      const account = await client.channelAccount.findFirst({ where: { tenantId, id: accountId } })
      if (!account) return
      const day = todayKey(sentAt, account.timezone)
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
      return Boolean(await sendIdempotencyRow(client, tenantId, idempotencyKey))
    },
    async getSendIdempotencyState(tenantId, idempotencyKey) {
      const row = await sendIdempotencyRow(client, tenantId, idempotencyKey)
      return row ? emailSendRecord(row.payload, row.status, row.updatedAt) : null
    },
    async reserveSendIdempotency(tenantId, idempotencyKey, requestHash, reservedAt) {
      try {
        const row = await client.jobRun.create({
          data: {
            tenantId,
            kind: "email-send-idempotency",
            idempotencyKey,
            payload: { key: idempotencyKey, requestHash, state: "pending" },
            status: "pending",
            runAt: reservedAt,
            createdAt: reservedAt,
            updatedAt: reservedAt,
          },
        })
        return {
          reserved: true,
          record: emailSendRecord(row.payload, row.status, row.updatedAt)!,
        }
      } catch (error) {
        if (!isUniqueConstraintError(error)) throw error
        const winner = await sendIdempotencyRow(client, tenantId, idempotencyKey)
        if (!winner) throw error
        return {
          reserved: false,
          record: emailSendRecord(winner.payload, winner.status, winner.updatedAt) ?? {
            state: "manual-review",
            requestHash: null,
            updatedAt: winner.updatedAt,
          },
        }
      }
    },
    async saveSendIdempotency(tenantId, idempotencyKey, state = "completed", updatedAt) {
      const existing = await sendIdempotencyRow(client, tenantId, idempotencyKey)
      if (existing) {
        const payload = emailSendPayload(existing.payload)
        await client.jobRun.update({
          where: { id: existing.id },
          data: {
            idempotencyKey,
            payload: { ...payload, key: idempotencyKey, state },
            status: journalStatus(state),
            ...(updatedAt ? { updatedAt } : {}),
          },
        })
        return
      }
      await client.jobRun.create({
        data: {
          tenantId,
          kind: "email-send-idempotency",
          idempotencyKey,
          payload: { key: idempotencyKey, state },
          status: journalStatus(state),
          ...(updatedAt ? { runAt: updatedAt, createdAt: updatedAt, updatedAt } : {}),
        },
      })
    },
    async markSendIdempotencyManualReview(tenantId, idempotencyKey, requestHash, updatedAt) {
      const requestFence = requestHash === null
        ? Prisma.sql`"payload"->>'requestHash' IS NULL`
        : Prisma.sql`"payload"->>'requestHash' = ${requestHash}`
      const updated = await client.$executeRaw(Prisma.sql`
        UPDATE "JobRun"
        SET "payload" = jsonb_set("payload", '{state}', '"manual-review"'),
            "status" = 'manual-review',
            "updatedAt" = ${updatedAt}
        WHERE "tenantId" = ${tenantId}
          AND "kind" = 'email-send-idempotency'
          AND "idempotencyKey" = ${idempotencyKey}
          AND "status" = 'pending'
          AND "payload"->>'state' = 'pending'
          AND ${requestFence}
      `)
      return updated === 1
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
        ? await client.conversation.findFirst({
            where: {
              tenantId: input.tenantId,
              id: input.conversationId,
              channel: "email",
              channelAccountId: input.channelAccountId,
            },
          })
        : null
      if (input.conversationId && !existingConversation) {
        throw new Error("Email conversation does not belong to channel account")
      }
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
          tenantId_channel_channelAccountId_externalThreadId: {
            tenantId: input.tenantId,
            channel: "email",
            channelAccountId: input.channelAccountId,
            externalThreadId: input.externalThreadId,
          },
        },
        create: {
          tenantId: input.tenantId,
          leadId: input.leadId,
          campaignId: input.campaignId,
          channel: "email",
          channelAccountId: input.channelAccountId,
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
      await client.$transaction(async (transaction) => {
        const message = await transaction.message.create({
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
        if (input.attachments?.length) {
          await transaction.attachment.createMany({
            data: input.attachments.map((attachment) => ({
              tenantId: input.tenantId,
              messageId: message.id,
              fileName: attachment.fileName,
              mimeType: attachment.mimeType,
              size: attachment.size,
            })),
          })
        }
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

async function sendIdempotencyRow(client: PrismaClient, tenantId: string, idempotencyKey: string) {
  const indexed = await client.jobRun.findFirst({
    where: { tenantId, kind: "email-send-idempotency", idempotencyKey },
  })
  if (indexed) return indexed

  const rows = await client.jobRun.findMany({
    where: { tenantId, kind: "email-send-idempotency", idempotencyKey: null },
    orderBy: { createdAt: "desc" },
  })
  return rows.find((row) => {
    const payload = row.payload
    return Boolean(payload && typeof payload === "object" && !Array.isArray(payload)
      && (payload as Record<string, unknown>).key === idempotencyKey)
  }) ?? null
}

function emailSendState(payload: unknown, status: string): EmailSendIdempotencyState | null {
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const state = (payload as Record<string, unknown>).state
    if (state === "pending"
      || state === "provider-accepted"
      || state === "manual-review"
      || state === "failed"
      || state === "completed") return state
  }
  if (status === "done") return "completed"
  if (status === "failed") return "failed"
  return null
}

function emailSendRecord(
  payload: unknown,
  status: string,
  updatedAt: Date,
) {
  const state = emailSendState(payload, status)
  if (!state) return null
  const record = emailSendPayload(payload)
  return {
    state,
    requestHash: typeof record.requestHash === "string" ? record.requestHash : null,
    updatedAt: new Date(updatedAt),
  }
}

function emailSendPayload(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === "object" && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : {}
}

function journalStatus(state: EmailSendIdempotencyState): string {
  return state === "completed" ? "done" : state
}

function isUniqueConstraintError(error: unknown): boolean {
  return Boolean(error
    && typeof error === "object"
    && "code" in error
    && (error as { code?: unknown }).code === "P2002")
}

async function upsertSendJob(client: PrismaClient, input: RecordSendAttemptInput) {
  if (input.sendJobId) {
    const job = await client.sendJob.findFirstOrThrow({ where: { id: input.sendJobId, tenantId: input.tenantId, campaignId: input.campaignId, leadId: input.leadId } })
    // The queue owns final status and retries for approved scheduled work.
    return job
  }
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
