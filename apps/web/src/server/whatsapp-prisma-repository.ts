import { Prisma, type PrismaClient } from "@prisma/client"

import {
  createFileSystemWhatsAppAttachmentStore,
  defaultWhatsAppAttachmentRoot,
  type WhatsAppAttachmentStore,
} from "./attachment-storage"
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_COUNT } from "../lib/email/attachment-rules"
import { prisma as defaultPrisma } from "./db"
import type { RequestActor } from "./request-actor"
import type {
  ClaimWhatsAppWorkInput,
  UpdateWhatsAppAccountInput,
  WhatsAppAccountRecord,
  WhatsAppAccountStatus,
  WhatsAppAcknowledgementStatus,
  WhatsAppEventRecord,
  WhatsAppEventStatus,
  WhatsAppEventType,
  WhatsAppJobRecord,
  WhatsAppJobStatus,
  WhatsAppJobType,
  WhatsAppPayload,
  WhatsAppRepository,
} from "./whatsapp-types"

export interface PendingWhatsAppAttachment {
  fileName: string
  mimeType: string
  content: Buffer
}

export interface AcceptPendingWhatsAppSendInput {
  accountId: string
  conversationId?: string
  externalChatId: string
  recipientHandle: string
  text: string
  attachments?: PendingWhatsAppAttachment[]
  idempotencyKey: string
  createdAt: Date
  availableAt: Date
  maxAttempts: number
}

export class WhatsAppSendConflictError extends Error {
  constructor() {
    super("WhatsApp reply idempotency key conflicts with another WhatsApp reply")
    this.name = "WhatsAppSendConflictError"
  }
}

export class WhatsAppLifecycleCooldownError extends Error {
  readonly reconnectAllowedAt: Date

  constructor(reconnectAllowedAt: Date) {
    super("WhatsApp authentication is cooling down")
    this.reconnectAllowedAt = reconnectAllowedAt
  }
}

export interface AcceptedPendingWhatsAppSend {
  jobId: string
  jobStatus: WhatsAppJobStatus
  conversationId: string
  messageId: string
  messageStatus: string
}

export interface FinalizeAccountDeletionInput {
  accountId: string
  jobId: string
  workerId: string
  completedAt: Date
}

export interface FinalizeSentWhatsAppJobInput {
  jobId: string
  workerId: string
  accountId: string
  messageId: string
  providerMessageId: string
  sendAttemptToken: string
  sentAt: Date
  now: Date
}

export interface BeginSendAttemptInput {
  jobId: string
  workerId: string
  accountId: string
  messageId: string
  sendAttemptToken: string
  startedAt: Date
  now: Date
}

export interface PersistProviderAcceptanceInput {
  jobId: string
  accountId: string
  messageId: string
  providerMessageId: string
  sendAttemptToken: string
  acceptedAt: Date
}

export interface AbortSendAttemptInput {
  accountId: string
  messageId: string
  sendAttemptToken: string
}

export interface MarkSendForManualReviewInput {
  jobId: string
  accountId: string
  messageId: string
  sendAttemptToken: string
  reviewedAt: Date
}

export interface ReconcileSentWhatsAppJobInput {
  jobId: string
  workerId: string
  accountId: string
  messageId: string
  now: Date
}

export interface RenewWhatsAppJobLeaseInput {
  jobId: string
  workerId: string
  now: Date
  leaseDurationMs: number
}

export interface RescheduleWhatsAppJobInput {
  jobId: string
  workerId: string
  now: Date
  availableAt: Date
}

export interface WhatsAppWorkerRepository {
  listRecoveryAccounts(): Promise<WhatsAppAccountRecord[]>
  completeAuthenticationAttempt(input: {
    accountId: string
    authAttemptStartedAt: Date
    connectedAt: Date
    phoneNumber: string
    displayName?: string
  }): Promise<boolean>
  failAuthenticationAttempt(input: {
    accountId: string
    authAttemptStartedAt: Date
    failedAt: Date
    error: string
    failureThreshold: 2
    cooldownMs: 21_600_000
  }): Promise<boolean>
  interruptAuthenticationAttempts(at: Date): Promise<number>
  findWorkerAccount(accountId: string): Promise<WhatsAppAccountRecord | null>
  sentWindow(accountId: string, since: Date): Promise<{ count: number; oldestSentAt: Date | null }>
  acceptPendingSend(input: AcceptPendingWhatsAppSendInput): Promise<AcceptedPendingWhatsAppSend>
  loadOutboundAttachment(
    attachmentId: string,
  ): Promise<{ fileName: string; mimeType: string; data: string } | null>
  beginSendAttempt(input: BeginSendAttemptInput): Promise<"started" | "already-started" | "lost-lease" | "state-conflict">
  abortSendAttempt(input: AbortSendAttemptInput): Promise<boolean>
  persistProviderAcceptance(input: PersistProviderAcceptanceInput): Promise<"persisted" | "already-persisted" | "stale-attempt">
  markSendForManualReview(input: MarkSendForManualReviewInput): Promise<boolean>
  finalizeSentJob(input: FinalizeSentWhatsAppJobInput): Promise<"finalized" | "already-finalized" | "lost-lease">
  reconcileSentJob(input: ReconcileSentWhatsAppJobInput): Promise<"completed" | "not-sent" | "manual-review" | "lost-lease">
  renewJobLease(input: RenewWhatsAppJobLeaseInput): Promise<boolean>
  rescheduleJob(input: RescheduleWhatsAppJobInput): Promise<boolean>
  markMessageFailed(messageId: string, accountId: string): Promise<boolean>
  finalizeAccountDeletion(input: FinalizeAccountDeletionInput): Promise<boolean>
}

const MESSAGE_STATUS_RANK: Record<"provider-accepted" | WhatsAppAcknowledgementStatus, number> = {
  "provider-accepted": 1,
  sent: 2,
  delivered: 3,
  read: 4,
}

export function createPrismaWhatsAppRepository(
  client: PrismaClient = defaultPrisma,
  options: { attachmentStore?: WhatsAppAttachmentStore } = {},
): WhatsAppRepository & WhatsAppWorkerRepository {
  const attachmentStore = options.attachmentStore
    ?? createFileSystemWhatsAppAttachmentStore(defaultWhatsAppAttachmentRoot(process.env))
  return {
    async listRecoveryAccounts() {
      const rows = await client.$queryRaw<AccountRow[]>(Prisma.sql`
        SELECT account.*
        FROM "WhatsAppAccount" AS account
        WHERE account."status" IN ('connected', 'connecting', 'reconnecting')
          AND NOT EXISTS (
            SELECT 1
            FROM "WhatsAppJob" AS job
            WHERE job."accountId" = account."id"
              AND job."type" IN ('start-session', 'stop-session', 'delete-session')
              AND job."status" NOT IN ('completed', 'failed')
          )
        ORDER BY account."updatedAt" ASC
      `)
      return rows.map(toAccountRecord)
    },

    async completeAuthenticationAttempt(input) {
      const accountId = requiredOpaqueValue(input.accountId, "accountId")
      const phoneNumber = requiredOpaqueValue(input.phoneNumber, "phoneNumber")
      validateDate(input.authAttemptStartedAt, "authAttemptStartedAt")
      validateDate(input.connectedAt, "connectedAt")
      return client.$transaction(async (transaction) => {
        const updated = await transaction.whatsAppAccount.updateMany({
          where: {
            id: accountId,
            authAttemptStartedAt: input.authAttemptStartedAt,
          },
          data: {
            status: "connected",
            phoneNumber,
            ...(input.displayName !== undefined ? { displayName: input.displayName.trim() } : {}),
            lastConnectedAt: input.connectedAt,
            lastError: null,
            authAttemptStartedAt: null,
            authAttemptExpiresAt: null,
            reconnectAllowedAt: null,
            consecutiveAuthFailures: 0,
          },
        })
        return updated.count === 1
      })
    },

    async failAuthenticationAttempt(input) {
      const accountId = requiredOpaqueValue(input.accountId, "accountId")
      validateDate(input.authAttemptStartedAt, "authAttemptStartedAt")
      validateDate(input.failedAt, "failedAt")
      positiveInteger(input.failureThreshold, "failureThreshold")
      positiveInteger(input.cooldownMs, "cooldownMs")
      const reconnectAllowedAt = new Date(input.failedAt.getTime() + input.cooldownMs)
      validateDate(reconnectAllowedAt, "reconnectAllowedAt")
      const [updated] = await client.$transaction([
        client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          UPDATE "WhatsAppAccount"
          SET "status" = 'action-required',
              "lastDisconnectedAt" = ${input.failedAt},
              "lastError" = ${input.error},
              "authAttemptStartedAt" = NULL,
              "authAttemptExpiresAt" = NULL,
              "reconnectAllowedAt" = CASE
                WHEN "consecutiveAuthFailures" + 1 >= ${input.failureThreshold}
                THEN ${reconnectAllowedAt}
                ELSE NULL
              END,
              "consecutiveAuthFailures" = "consecutiveAuthFailures" + 1,
              "updatedAt" = ${input.failedAt}
          WHERE "id" = ${accountId}
            AND "authAttemptStartedAt" = ${input.authAttemptStartedAt}
          RETURNING "id"
        `),
      ])
      return updated.length === 1
    },

    async interruptAuthenticationAttempts(at) {
      validateDate(at, "at")
      return client.$transaction(async (transaction) => {
        await transaction.$executeRaw(Prisma.sql`
          UPDATE "WhatsAppJob"
          SET "status" = 'failed',
              "failedAt" = ${at},
              "lockedAt" = NULL,
              "leaseExpiresAt" = NULL,
              "lockedBy" = NULL,
              "lastError" = 'WhatsApp authentication was interrupted by worker restart',
              "updatedAt" = ${at}
          WHERE "type" = 'start-session'
            AND "status" IN ('pending', 'processing', 'retryable')
        `)
        const updated = await transaction.whatsAppAccount.updateMany({
          where: { status: { in: ["connecting", "reconnecting"] } },
          data: {
            status: "action-required",
            lastDisconnectedAt: at,
            lastError: "WhatsApp authentication was interrupted by worker restart",
            authAttemptStartedAt: null,
            authAttemptExpiresAt: null,
          },
        })
        return updated.count
      })
    },

    async createAccount(actor, input) {
      const sessionKey = requiredOpaqueValue(input.sessionKey, "sessionKey")
      const credentialStorageKey = requiredOpaqueValue(input.credentialStorageKey, "credentialStorageKey")
      const row = await client.whatsAppAccount.create({
        data: {
          tenantId: actor.tenantId,
          ownerUserId: actor.userId,
          sessionKey,
          credentialStorageKey,
          displayName: input.displayName?.trim() ?? "",
          engine: input.engine?.trim() || "whatsapp-web.js",
          dailyLimit: positiveInteger(input.dailyLimit ?? 30, "dailyLimit"),
        },
      })
      return toAccountRecord(row)
    },

    async listAccounts(actor) {
      const rows = await client.whatsAppAccount.findMany({
        where: accountActorWhere(actor),
        orderBy: { createdAt: "desc" },
      })
      return rows.map(toAccountRecord)
    },

    async findAccount(actor, accountId) {
      const row = await client.whatsAppAccount.findFirst({
        where: { id: accountId, ...accountActorWhere(actor) },
      })
      return row ? toAccountRecord(row) : null
    },

    async findOwnedAccount(actor, accountId) {
      const row = await client.whatsAppAccount.findFirst({
        where: { id: accountId, tenantId: actor.tenantId, ownerUserId: actor.userId },
      })
      return row ? toAccountRecord(row) : null
    },

    async findAccountBySessionKey(sessionKey) {
      const normalized = sessionKey.trim()
      if (!normalized) return null
      const row = await client.whatsAppAccount.findUnique({ where: { sessionKey: normalized } })
      return row ? toAccountRecord(row) : null
    },

    async findWorkerAccount(accountId) {
      const row = await client.whatsAppAccount.findUnique({ where: { id: accountId } })
      return row ? toAccountRecord(row) : null
    },

    async sentWindow(accountId, since) {
      const where = {
        channelAccountId: accountId,
        channel: "whatsapp",
        direction: "outgoing",
        status: { in: ["sent", "delivered", "read"] },
        sentAt: { gt: since },
      }
      const [count, oldest] = await Promise.all([
        client.message.count({ where }),
        client.message.findFirst({
          where,
          orderBy: [{ sentAt: "asc" }, { id: "asc" }],
          select: { sentAt: true },
        }),
      ])
      return { count, oldestSentAt: oldest?.sentAt ?? null }
    },

    async updateOwnedAccount(actor, accountId, input) {
      const updated = await client.whatsAppAccount.updateMany({
        where: {
          id: accountId,
          tenantId: actor.tenantId,
          ownerUserId: actor.userId,
          ...deletionStatusFence(input),
        },
        data: accountLifecycleData(input),
      })
      if (updated.count !== 1) return null
      const row = await client.whatsAppAccount.findUnique({ where: { id: accountId } })
      return row ? toAccountRecord(row) : null
    },

    async updateAccountLifecycle(accountId, input) {
      const updated = await client.whatsAppAccount.updateMany({
        where: { id: accountId, ...deletionStatusFence(input) },
        data: accountLifecycleData(input),
      })
      if (updated.count !== 1) return null
      const row = await client.whatsAppAccount.findUnique({ where: { id: accountId } })
      return row ? toAccountRecord(row) : null
    },

    async deleteOwnedAccount(actor, accountId) {
      const deleted = await client.whatsAppAccount.deleteMany({
        where: { id: accountId, tenantId: actor.tenantId, ownerUserId: actor.userId },
      })
      return deleted.count === 1
    },

    async recordHeartbeat(accountId, workerId, at) {
      const updated = await client.whatsAppAccount.updateMany({
        where: { id: accountId },
        data: {
          workerId: requiredOpaqueValue(workerId, "workerId"),
          workerHeartbeatAt: at,
        },
      })
      return updated.count === 1
    },

    async incrementSentCounter(accountId, sentAt) {
      return client.$transaction(async (transaction) => {
        const account = await transaction.whatsAppAccount.findUnique({ where: { id: accountId } })
        if (!account) return null
        const sentTodayDate = sentAt.toISOString().slice(0, 10)
        const row = await transaction.whatsAppAccount.update({
          where: { id: accountId },
          data: {
            sentTodayDate,
            sentToday: account.sentTodayDate === sentTodayDate ? { increment: 1 } : 1,
            lastActivityAt: sentAt,
          },
        })
        return toAccountRecord(row)
      })
    },

    async acceptLifecycle(input) {
      const idempotencyKey = requiredOpaqueValue(input.idempotencyKey, "idempotencyKey")
      const maxAttempts = positiveInteger(input.maxAttempts ?? 5, "maxAttempts")
      const availableAt = input.availableAt ?? new Date()
      validateDate(availableAt, "availableAt")
      if (input.type === "start-session" && input.authAttemptExpiresAt !== undefined) {
        validateDate(input.authAttemptExpiresAt, "authAttemptExpiresAt")
      }
      return client.$transaction(async (transaction) => {
        const acceptingWork = await fenceAccountForNewWork(transaction, input.accountId, input.actor)
        const account = await transaction.whatsAppAccount.findFirst({
          where: {
            id: input.accountId,
            tenantId: input.actor.tenantId,
            ownerUserId: input.actor.userId,
          },
        })
        if (!account) return null
        const existingJob = await transaction.whatsAppJob.findUnique({
          where: { accountId_idempotencyKey: { accountId: account.id, idempotencyKey } },
        })
        if (existingJob) {
          if (existingJob.type !== input.type) {
            throw new Error("WhatsApp lifecycle idempotency key conflicts with another operation")
          }
          return { account: toAccountRecord(account), job: toJobRecord(existingJob) }
        }
        if (input.type === "start-session"
          && account.reconnectAllowedAt
          && account.reconnectAllowedAt > availableAt) {
          throw new WhatsAppLifecycleCooldownError(account.reconnectAllowedAt)
        }
        if (input.type === "start-session" && account.status === input.status) {
          const activeStart = await transaction.whatsAppJob.findFirst({
            where: {
              accountId: account.id,
              type: "start-session",
              status: { in: ["pending", "processing", "retryable", "completed"] },
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          })
          if (activeStart) return { account: toAccountRecord(account), job: toJobRecord(activeStart) }
        }
        if (!acceptingWork) return null
        const updated = await transaction.whatsAppAccount.update({
          where: { id: account.id },
          data: {
            status: input.status,
            ...(input.type === "start-session"
              ? {
                  authAttemptStartedAt: availableAt,
                  authAttemptExpiresAt: input.authAttemptExpiresAt ?? null,
                }
              : input.type === "stop-session" || input.type === "delete-session"
                ? { authAttemptStartedAt: null, authAttemptExpiresAt: null }
                : {}),
          },
        })
        const job = await transaction.whatsAppJob.create({
          data: {
            tenantId: account.tenantId,
            accountId: account.id,
            type: input.type,
            payload: input.payload as Prisma.InputJsonValue,
            idempotencyKey,
            availableAt,
            maxAttempts,
          },
        })
        return { account: toAccountRecord(updated), job: toJobRecord(job) }
      })
    },

    async enqueueJob(input) {
      const idempotencyKey = requiredOpaqueValue(input.idempotencyKey, "idempotencyKey")
      return client.$transaction(async (transaction) => {
        const acceptingWork = await fenceAccountForNewWork(transaction, input.accountId)
        const account = await requiredAccount(transaction, input.accountId)
        const existingJob = await transaction.whatsAppJob.findUnique({
          where: { accountId_idempotencyKey: { accountId: account.id, idempotencyKey } },
        })
        if (existingJob) return toJobRecord(existingJob)
        if (!acceptingWork) throw new Error("WhatsApp account is being deleted")
        const row = await transaction.whatsAppJob.create({
          data: {
            tenantId: account.tenantId,
            accountId: account.id,
            type: input.type,
            payload: input.payload as Prisma.InputJsonValue,
            idempotencyKey,
            availableAt: input.availableAt ?? new Date(),
            maxAttempts: positiveInteger(input.maxAttempts ?? 5, "maxAttempts"),
          },
        })
        return toJobRecord(row)
      })
    },

    async acceptPendingSend(input) {
      const accountId = requiredOpaqueValue(input.accountId, "accountId")
      const idempotencyKey = requiredOpaqueValue(input.idempotencyKey, "idempotencyKey")
      const attachments = normalizePendingAttachments(input.attachments)
      try {
        if (attachments.length) {
          // Replay check before staging media bytes on disk.
          const existingJob = await client.whatsAppJob.findUnique({
            where: { accountId_idempotencyKey: { accountId, idempotencyKey } },
          })
          if (existingJob) {
            if (existingJob.type !== "send-text") {
              throw new WhatsAppSendConflictError()
            }
            return acceptedSendFromJob(client, existingJob, input)
          }
        }
        const stored = await stageOutboundAttachments(attachmentStore, attachments)
        let storedCommitted = false
        try {
          const receipt = await client.$transaction(async (transaction) => {
            const acceptingWork = await fenceAccountForNewWork(transaction, accountId)
            const account = await requiredAccount(transaction, accountId)
            const existingJob = await transaction.whatsAppJob.findUnique({
              where: { accountId_idempotencyKey: { accountId: account.id, idempotencyKey } },
            })
            if (existingJob) {
              if (existingJob.type !== "send-text") {
                throw new WhatsAppSendConflictError()
              }
              return acceptedSendFromJob(transaction, existingJob, input)
            }
            if (!acceptingWork) throw new Error("WhatsApp account is being deleted")

            const recipientHandle = requiredOpaqueValue(input.recipientHandle, "recipientHandle")
            const text = attachments.length ? input.text.trim() : requiredOpaqueValue(input.text, "text")
            const conversation = await upsertWhatsAppConversation(transaction, account, {
              externalChatId: input.externalChatId,
              customerHandle: recipientHandle,
              customerName: "",
              preview: text || stored[0]?.fileName || "",
              status: "waiting",
              occurredAt: input.createdAt,
            })
            if (input.conversationId && conversation.id !== input.conversationId) {
              throw new WhatsAppSendConflictError()
            }
            const receipts: AcceptedPendingWhatsAppSend[] = []
            const sends = stored.length ? stored : [null]
            for (const [index, media] of sends.entries()) {
              const caption = index === 0 ? text : ""
              const message = await transaction.message.create({
                data: {
                  tenantId: account.tenantId,
                  conversationId: conversation.id,
                  channelAccountId: account.id,
                  channel: "whatsapp",
                  direction: "outgoing",
                  fromName: account.displayName,
                  fromHandle: account.phoneNumber ?? "",
                  toHandle: recipientHandle,
                  originalText: caption,
                  providerMessageId: "",
                  status: "pending",
                  createdAt: input.createdAt,
                },
              })
              const attachment = media
                ? await transaction.attachment.create({
                    data: {
                      tenantId: account.tenantId,
                      messageId: message.id,
                      fileName: media.fileName,
                      mimeType: media.mimeType,
                      size: media.size,
                      storagePath: media.storagePath,
                    },
                  })
                : null
              const payload = {
                conversationId: conversation.id,
                messageId: message.id,
                recipient: recipientHandle,
                text: caption,
                externalChatId: input.externalChatId,
                ...(media && attachment
                  ? {
                      media: {
                        attachmentId: attachment.id,
                        fileName: media.fileName,
                        mimeType: media.mimeType,
                      },
                    }
                  : {}),
              }
              const job = await transaction.whatsAppJob.create({
                data: {
                  tenantId: account.tenantId,
                  accountId: account.id,
                  type: "send-text",
                  payload,
                  idempotencyKey: index === 0 ? idempotencyKey : `${idempotencyKey}:media:${index}`,
                  availableAt: input.availableAt,
                  maxAttempts: positiveInteger(input.maxAttempts, "maxAttempts"),
                },
              })
              receipts.push({
                jobId: job.id,
                jobStatus: job.status as WhatsAppJobStatus,
                conversationId: conversation.id,
                messageId: message.id,
                messageStatus: message.status,
              })
            }
            const receipt = receipts[0]
            if (!receipt) throw new Error("WhatsApp reply could not be accepted")
            storedCommitted = true
            return receipt
          })
          return receipt
        } finally {
          if (!storedCommitted) {
            await Promise.all(
              stored.map((media) => attachmentStore.remove(media.storagePath).catch(() => undefined)),
            )
          }
        }
      } catch (error) {
        if (!isConcurrentInsertRace(error)) throw error
        const winner = await client.whatsAppJob.findUnique({
          where: { accountId_idempotencyKey: { accountId, idempotencyKey } },
        })
        if (!winner) throw error
        if (winner.type !== "send-text") throw new WhatsAppSendConflictError()
        return acceptedSendFromJob(client, winner, input)
      }
    },

    async loadOutboundAttachment(attachmentId) {
      const normalized = requiredOpaqueValue(attachmentId, "attachmentId")
      const attachment = await client.attachment.findUnique({ where: { id: normalized } })
      if (!attachment?.storagePath) return null
      const bytes = await attachmentStore.read(attachment.storagePath)
      if (!bytes) return null
      return {
        fileName: attachment.fileName,
        mimeType: attachment.mimeType,
        data: bytes.toString("base64"),
      }
    },

    async beginSendAttempt(input) {
      const sendAttemptToken = requiredOpaqueValue(input.sendAttemptToken, "sendAttemptToken")
      validateDate(input.startedAt, "startedAt")
      validateDate(input.now, "now")
      const started = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        UPDATE "Message"
        SET "status" = 'sending',
            "sendAttemptToken" = ${sendAttemptToken},
            "sendStartedAt" = ${input.startedAt},
            "sendReviewRequiredAt" = NULL
        WHERE "id" = ${input.messageId}
          AND "channelAccountId" = ${input.accountId}
          AND "channel" = 'whatsapp'
          AND "direction" = 'outgoing'
          AND "status" = 'pending'
          AND EXISTS (
            SELECT 1
            FROM "WhatsAppJob" AS owned_job
            WHERE owned_job."id" = ${input.jobId}
              AND owned_job."accountId" = ${input.accountId}
              AND owned_job."type" = 'send-text'
              AND owned_job."status" = 'processing'
              AND owned_job."lockedBy" = ${requiredOpaqueValue(input.workerId, "workerId")}
              AND owned_job."leaseExpiresAt" > ${input.now}
          )
        RETURNING "id"
      `)
      if (started.length === 1) return "started"
      const existing = await client.message.findFirst({
        where: {
          id: input.messageId,
          channelAccountId: input.accountId,
          channel: "whatsapp",
        },
        select: { status: true, sendAttemptToken: true },
      })
      if (existing?.status === "sending" && existing.sendAttemptToken === sendAttemptToken) {
        return "already-started"
      }
      if (existing && existing.status !== "pending") return "state-conflict"
      return "lost-lease"
    },

    async abortSendAttempt(input) {
      const updated = await client.message.updateMany({
        where: {
          id: input.messageId,
          channelAccountId: input.accountId,
          channel: "whatsapp",
          status: "sending",
          sendAttemptToken: requiredOpaqueValue(input.sendAttemptToken, "sendAttemptToken"),
        },
        data: {
          status: "pending",
          sendAttemptToken: null,
          sendStartedAt: null,
        },
      })
      return updated.count === 1
    },

    async persistProviderAcceptance(input) {
      const providerMessageId = requiredOpaqueValue(input.providerMessageId, "providerMessageId")
      const sendAttemptToken = requiredOpaqueValue(input.sendAttemptToken, "sendAttemptToken")
      validateDate(input.acceptedAt, "acceptedAt")
      const persisted = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        UPDATE "Message"
        SET "status" = 'provider-accepted',
            "providerMessageId" = ${providerMessageId},
            "sentAt" = ${input.acceptedAt}
        WHERE "id" = ${input.messageId}
          AND "channelAccountId" = ${input.accountId}
          AND "channel" = 'whatsapp'
          AND "status" = 'sending'
          AND "sendAttemptToken" = ${sendAttemptToken}
        RETURNING "id"
      `)
      if (persisted.length === 1) return "persisted"
      const existing = await client.message.findFirst({
        where: {
          id: input.messageId,
          channelAccountId: input.accountId,
          channel: "whatsapp",
          status: { in: ["provider-accepted", "sent", "delivered", "read"] },
          providerMessageId,
          sendAttemptToken,
          sentAt: input.acceptedAt,
        },
        select: { id: true },
      })
      return existing ? "already-persisted" : "stale-attempt"
    },

    async markSendForManualReview(input) {
      const sendAttemptToken = requiredOpaqueValue(input.sendAttemptToken, "sendAttemptToken")
      validateDate(input.reviewedAt, "reviewedAt")
      return client.$transaction(async (transaction) => {
        const message = await transaction.message.findFirst({
          where: {
            id: input.messageId,
            channelAccountId: input.accountId,
            channel: "whatsapp",
            sendAttemptToken,
            status: {
              in: ["sending", "provider-accepted", "sent", "delivered", "read", "manual-review"],
            },
          },
          select: { id: true, status: true },
        })
        if (!message) return false
        await transaction.whatsAppJob.updateMany({
          where: {
            id: input.jobId,
            accountId: input.accountId,
            type: "send-text",
            status: { notIn: ["completed", "failed"] },
          },
          data: failedManualReviewJobData(input.reviewedAt),
        })
        await transaction.message.update({
          where: { id: message.id },
          data: {
            ...(message.status === "sending" ? { status: "manual-review" } : {}),
            sendReviewRequiredAt: input.reviewedAt,
          },
        })
        return true
      })
    },

    async finalizeSentJob(input) {
      const providerMessageId = requiredOpaqueValue(input.providerMessageId, "providerMessageId")
      const sendAttemptToken = requiredOpaqueValue(input.sendAttemptToken, "sendAttemptToken")
      validateDate(input.sentAt, "sentAt")
      validateDate(input.now, "now")
      return client.$transaction(async (transaction) => {
        const [job, message] = await Promise.all([
          transaction.whatsAppJob.findFirst({
            where: {
              id: input.jobId,
              accountId: input.accountId,
              type: "send-text",
            },
          }),
          transaction.message.findFirst({
            where: {
              id: input.messageId,
              channelAccountId: input.accountId,
              channel: "whatsapp",
            },
          }),
        ])
        if (job?.status === "completed"
          && message?.providerMessageId === providerMessageId
          && message.sendAttemptToken === sendAttemptToken
          && sentMessageStatus(message.status)) {
          return "already-finalized"
        }
        if (!job
          || !message
          || !acceptedMessageStatus(message.status)
          || message.providerMessageId !== providerMessageId
          || message.sendAttemptToken !== sendAttemptToken
          || message.sentAt?.getTime() !== input.sentAt.getTime()) {
          return "lost-lease"
        }

        const completed = await transaction.whatsAppJob.updateMany({
          where: {
            id: input.jobId,
            accountId: input.accountId,
            type: "send-text",
            status: "processing",
            lockedBy: requiredOpaqueValue(input.workerId, "workerId"),
            leaseExpiresAt: { gt: input.now },
          },
          data: completedJobData(input.now),
        })
        if (completed.count !== 1) return "lost-lease"
        if (message.status === "provider-accepted") {
          const sent = await transaction.message.updateMany({
            where: {
              id: input.messageId,
              channelAccountId: input.accountId,
              channel: "whatsapp",
              status: "provider-accepted",
              providerMessageId,
              sendAttemptToken,
              sentAt: input.sentAt,
            },
            data: {
              status: "sent",
            },
          })
          if (sent.count !== 1) throw new Error("WhatsApp provider acceptance was not found")
        }

        const account = await requiredAccount(transaction, input.accountId)
        const sentTodayDate = input.sentAt.toISOString().slice(0, 10)
        await transaction.whatsAppAccount.update({
          where: { id: account.id },
          data: {
            sentTodayDate,
            sentToday: account.sentTodayDate === sentTodayDate ? { increment: 1 } : 1,
            lastActivityAt: input.sentAt,
          },
        })
        return "finalized"
      })
    },

    async reconcileSentJob(input) {
      validateDate(input.now, "now")
      return client.$transaction(async (transaction) => {
        const message = await transaction.message.findFirst({
          where: {
            id: input.messageId,
            channelAccountId: input.accountId,
            channel: "whatsapp",
          },
          select: {
            id: true,
            status: true,
            providerMessageId: true,
            sentAt: true,
            sendAttemptToken: true,
          },
        })
        if (!message) return "not-sent"
        if (message.status === "sending" || message.status === "manual-review") {
          const failed = await transaction.whatsAppJob.updateMany({
            where: {
              id: input.jobId,
              accountId: input.accountId,
              type: "send-text",
              status: "processing",
              lockedBy: requiredOpaqueValue(input.workerId, "workerId"),
              leaseExpiresAt: { gt: input.now },
            },
            data: failedManualReviewJobData(input.now),
          })
          if (failed.count !== 1) return "lost-lease"
          await transaction.message.update({
            where: { id: message.id },
            data: {
              status: "manual-review",
              sendReviewRequiredAt: input.now,
            },
          })
          return "manual-review"
        }
        if (!acceptedMessageStatus(message.status) || !message.providerMessageId) return "not-sent"
        const completed = await transaction.whatsAppJob.updateMany({
          where: {
            id: input.jobId,
            accountId: input.accountId,
            type: "send-text",
            status: "processing",
            lockedBy: requiredOpaqueValue(input.workerId, "workerId"),
            leaseExpiresAt: { gt: input.now },
          },
          data: completedJobData(input.now),
        })
        if (completed.count === 1) {
          if (message.status === "provider-accepted") {
            if (!message.sentAt) throw new Error("WhatsApp provider acceptance is missing its timestamp")
            const sent = await transaction.message.updateMany({
              where: {
                id: message.id,
                channelAccountId: input.accountId,
                channel: "whatsapp",
                status: "provider-accepted",
              },
              data: { status: "sent" },
            })
            if (sent.count !== 1) throw new Error("WhatsApp provider acceptance was not found")
          }
          if (message.sendAttemptToken || message.status === "provider-accepted") {
            if (!message.sentAt) throw new Error("WhatsApp provider acceptance is missing its timestamp")
            const account = await requiredAccount(transaction, input.accountId)
            const sentTodayDate = message.sentAt.toISOString().slice(0, 10)
            await transaction.whatsAppAccount.update({
              where: { id: account.id },
              data: {
                sentTodayDate,
                sentToday: account.sentTodayDate === sentTodayDate ? { increment: 1 } : 1,
                lastActivityAt: message.sentAt,
              },
            })
          }
          return "completed"
        }
        const job = await transaction.whatsAppJob.findUnique({
          where: { id: input.jobId },
          select: { status: true },
        })
        return job?.status === "completed" ? "completed" : "lost-lease"
      })
    },

    async renewJobLease(input) {
      validateDate(input.now, "now")
      const leaseExpiresAt = new Date(
        input.now.getTime() + positiveInteger(input.leaseDurationMs, "leaseDurationMs"),
      )
      const updated = await client.whatsAppJob.updateMany({
        where: {
          id: input.jobId,
          status: "processing",
          lockedBy: requiredOpaqueValue(input.workerId, "workerId"),
          leaseExpiresAt: { gt: input.now },
        },
        data: {
          lockedAt: input.now,
          leaseExpiresAt,
          updatedAt: input.now,
        },
      })
      return updated.count === 1
    },

    async rescheduleJob(input) {
      validateDate(input.now, "now")
      validateDate(input.availableAt, "availableAt")
      const updated = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        UPDATE "WhatsAppJob"
        SET "status" = 'retryable',
            "attempts" = CASE WHEN "attempts" > 0 THEN "attempts" - 1 ELSE 0 END,
            "availableAt" = ${input.availableAt},
            "lockedAt" = NULL,
            "leaseExpiresAt" = NULL,
            "lockedBy" = NULL,
            "lastError" = NULL,
            "updatedAt" = ${input.now}
        WHERE "id" = ${input.jobId}
          AND "status" = 'processing'
          AND "lockedBy" = ${requiredOpaqueValue(input.workerId, "workerId")}
          AND "leaseExpiresAt" > ${input.now}
        RETURNING "id"
      `)
      return updated.length === 1
    },

    async claimJob(input) {
      validateClaim(input)
      await client.$executeRaw(Prisma.sql`
        UPDATE "WhatsAppJob"
        SET "status" = 'failed',
            "failedAt" = ${input.now},
            "lockedAt" = NULL,
            "leaseExpiresAt" = NULL,
            "lockedBy" = NULL,
            "lastError" = 'WhatsApp job lease expired after maximum attempts',
            "updatedAt" = ${input.now}
        WHERE "status" = 'processing'
          AND "leaseExpiresAt" IS NOT NULL
          AND "leaseExpiresAt" <= ${input.now}
          AND "attempts" >= "maxAttempts"
          AND NOT EXISTS (
            SELECT 1
            FROM "Message" AS accepted_message
            WHERE "WhatsAppJob"."type" = 'send-text'
              AND accepted_message."id" = json_extract("WhatsAppJob"."payload", '$.messageId')
              AND accepted_message."channelAccountId" = "WhatsAppJob"."accountId"
              AND accepted_message."channel" = 'whatsapp'
              AND (
                accepted_message."status" = 'provider-accepted'
                OR (
                  accepted_message."sendAttemptToken" IS NOT NULL
                  AND accepted_message."status" IN ('sending', 'sent', 'delivered', 'read')
                )
              )
          )
      `)
      const leaseExpiresAt = new Date(input.now.getTime() + input.leaseDurationMs)
      const claimed = await client.$queryRaw<JobRow[]>(Prisma.sql`
          UPDATE "WhatsAppJob"
          SET "status" = 'processing',
              "attempts" = CASE WHEN EXISTS (
                SELECT 1
                FROM "Message" AS accepted_message
                WHERE "WhatsAppJob"."type" = 'send-text'
                  AND accepted_message."id" = json_extract("WhatsAppJob"."payload", '$.messageId')
                  AND accepted_message."channelAccountId" = "WhatsAppJob"."accountId"
                  AND accepted_message."channel" = 'whatsapp'
                  AND (
                    accepted_message."status" = 'provider-accepted'
                    OR (
                      accepted_message."sendAttemptToken" IS NOT NULL
                      AND accepted_message."status" IN ('sending', 'sent', 'delivered', 'read')
                    )
                  )
              ) THEN "attempts" ELSE "attempts" + 1 END,
              "lockedAt" = ${input.now},
              "leaseExpiresAt" = ${leaseExpiresAt},
              "lockedBy" = ${input.workerId},
              "updatedAt" = ${input.now}
          WHERE "id" = (
            SELECT candidate."id"
            FROM "WhatsAppJob" AS candidate
            WHERE (
              (candidate."status" IN ('pending', 'retryable') AND candidate."availableAt" <= ${input.now})
              OR (
                candidate."status" = 'processing'
                AND candidate."leaseExpiresAt" IS NOT NULL
                AND candidate."leaseExpiresAt" <= ${input.now}
              )
              )
              AND (
                candidate."attempts" < candidate."maxAttempts"
                OR EXISTS (
                  SELECT 1
                  FROM "Message" AS accepted_message
                  WHERE candidate."type" = 'send-text'
                    AND accepted_message."id" = json_extract(candidate."payload", '$.messageId')
                    AND accepted_message."channelAccountId" = candidate."accountId"
                    AND accepted_message."channel" = 'whatsapp'
                    AND (
                      accepted_message."status" = 'provider-accepted'
                      OR (
                        accepted_message."sendAttemptToken" IS NOT NULL
                        AND accepted_message."status" IN ('sending', 'sent', 'delivered', 'read')
                      )
                    )
                )
              )
              AND NOT EXISTS (
                SELECT 1
                FROM "WhatsAppJob" AS active_job
                WHERE active_job."accountId" = candidate."accountId"
                  AND active_job."status" = 'processing'
                  AND active_job."leaseExpiresAt" > ${input.now}
                  AND active_job."id" <> candidate."id"
              )
            ORDER BY candidate."availableAt" ASC, candidate."createdAt" ASC
            LIMIT 1
          )
            AND (
              ("status" IN ('pending', 'retryable') AND "availableAt" <= ${input.now})
              OR ("status" = 'processing' AND "leaseExpiresAt" IS NOT NULL AND "leaseExpiresAt" <= ${input.now})
            )
          RETURNING *
      `)
      const row = claimed[0]
      return row ? toJobRecord(row) : null
    },

    async completeJob(jobId, workerId, completedAt) {
      const updated = await client.whatsAppJob.updateMany({
        where: { id: jobId, status: "processing", lockedBy: workerId },
        data: {
          status: "completed",
          completedAt,
          lockedAt: null,
          leaseExpiresAt: null,
          lockedBy: null,
          lastError: null,
        },
      })
      return updated.count === 1
    },

    async retryJob(jobId, workerId, availableAt, lastError) {
      const updated = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        UPDATE "WhatsAppJob"
        SET "status" = CASE WHEN "attempts" >= "maxAttempts" THEN 'failed' ELSE 'retryable' END,
            "availableAt" = ${availableAt},
            "lockedAt" = NULL,
            "leaseExpiresAt" = NULL,
            "lockedBy" = NULL,
            "lastError" = ${lastError},
            "failedAt" = CASE WHEN "attempts" >= "maxAttempts" THEN ${availableAt} ELSE NULL END,
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${jobId}
          AND "status" = 'processing'
          AND "lockedBy" = ${workerId}
        RETURNING "id"
      `)
      return updated.length === 1
    },

    async failJob(jobId, workerId, failedAt, lastError) {
      const updated = await client.whatsAppJob.updateMany({
        where: { id: jobId, status: "processing", lockedBy: workerId },
        data: {
          status: "failed",
          failedAt,
          lockedAt: null,
          leaseExpiresAt: null,
          lockedBy: null,
          lastError,
        },
      })
      return updated.count === 1
    },

    async enqueueEvent(input) {
      await requiredAccount(client, input.accountId)
      const providerEventId = requiredOpaqueValue(input.providerEventId, "providerEventId")
      const row = await client.whatsAppEvent.upsert({
        where: { accountId_providerEventId: { accountId: input.accountId, providerEventId } },
        create: {
          accountId: input.accountId,
          providerEventId,
          type: input.type,
          payload: input.payload as Prisma.InputJsonValue,
          availableAt: input.availableAt ?? new Date(),
          maxAttempts: positiveInteger(input.maxAttempts ?? 5, "maxAttempts"),
        },
        update: {},
      })
      return toEventRecord(row)
    },

    async claimEvent(input) {
      validateClaim(input)
      await client.$executeRaw(Prisma.sql`
        UPDATE "WhatsAppEvent"
        SET "status" = 'failed',
            "lockedAt" = NULL,
            "leaseExpiresAt" = NULL,
            "lockedBy" = NULL,
            "lastError" = 'WhatsApp event lease expired after maximum attempts'
        WHERE (
            (
              "status" = 'processing'
              AND "leaseExpiresAt" IS NOT NULL
              AND "leaseExpiresAt" <= ${input.now}
            )
            OR "status" = 'pending'
          )
          AND "attempts" >= "maxAttempts"
      `)
      const leaseExpiresAt = new Date(input.now.getTime() + input.leaseDurationMs)
      const claimed = await client.$queryRaw<EventRow[]>(Prisma.sql`
          UPDATE "WhatsAppEvent"
          SET "status" = 'processing',
              "attempts" = "attempts" + 1,
              "lockedAt" = ${input.now},
              "leaseExpiresAt" = ${leaseExpiresAt},
              "lockedBy" = ${input.workerId}
          WHERE "id" = (
            SELECT candidate."id"
            FROM "WhatsAppEvent" AS candidate
            WHERE (
              (candidate."status" = 'pending' AND candidate."availableAt" <= ${input.now})
              OR (
                candidate."status" = 'processing'
                AND candidate."leaseExpiresAt" IS NOT NULL
                AND candidate."leaseExpiresAt" <= ${input.now}
              )
              )
              AND candidate."attempts" < candidate."maxAttempts"
            ORDER BY candidate."availableAt" ASC, candidate."createdAt" ASC
            LIMIT 1
          )
            AND (
              ("status" = 'pending' AND "availableAt" <= ${input.now})
              OR ("status" = 'processing' AND "leaseExpiresAt" IS NOT NULL AND "leaseExpiresAt" <= ${input.now})
            )
          RETURNING *
      `)
      const row = claimed[0]
      return row ? toEventRecord(row) : null
    },

    async completeEvent(eventId, workerId, processedAt) {
      const updated = await client.whatsAppEvent.updateMany({
        where: { id: eventId, status: "processing", lockedBy: workerId },
        data: {
          status: "completed",
          processedAt,
          lockedAt: null,
          leaseExpiresAt: null,
          lockedBy: null,
          lastError: null,
        },
      })
      return updated.count === 1
    },

    async failEvent(eventId, workerId, lastError, retryAt) {
      const updated = await client.whatsAppEvent.updateMany({
        where: { id: eventId, status: "processing", lockedBy: workerId },
        data: {
          status: retryAt ? "pending" : "failed",
          ...(retryAt ? { availableAt: retryAt } : {}),
          lockedAt: null,
          leaseExpiresAt: null,
          lockedBy: null,
          lastError,
        },
      })
      return updated.count === 1
    },

    async persistInboundMessage(input) {
      const providerMessageId = input.providerMessageId.trim()
      const account = await requiredAccount(client, input.accountId)
      if (providerMessageId) {
        const existing = await findWhatsAppProviderMessage(client, account.id, providerMessageId)
        if (existing) {
          return {
            conversationId: existing.conversationId,
            messageId: existing.id,
            duplicate: true,
          }
        }
      }

      const conversation = await upsertWhatsAppConversation(client, account, {
        externalChatId: input.externalChatId,
        customerHandle: input.senderHandle,
        customerName: input.senderName ?? "",
        preview: input.text,
        status: "open",
        occurredAt: input.occurredAt,
      })
      try {
        const message = await client.message.create({
          data: {
            tenantId: account.tenantId,
            conversationId: conversation.id,
            channelAccountId: account.id,
            channel: "whatsapp",
            direction: "incoming",
            fromName: input.senderName?.trim() ?? "",
            fromHandle: input.senderHandle,
            toHandle: account.phoneNumber ?? "",
            originalText: input.text,
            providerMessageId,
            status: "received",
            receivedAt: input.occurredAt,
            createdAt: input.occurredAt,
          },
        })
        if (input.attachment) {
          await persistInboundAttachment(client, attachmentStore, account.tenantId, message.id, input.attachment)
        }
        return { conversationId: conversation.id, messageId: message.id, duplicate: false }
      } catch (error) {
        if (providerMessageId) {
          const existing = await findWhatsAppProviderMessage(client, account.id, providerMessageId)
            .catch(() => null)
          if (existing) {
            return {
              conversationId: existing.conversationId,
              messageId: existing.id,
              duplicate: true,
            }
          }
        }
        throw error
      }
    },

    async persistPendingMessage(input) {
      return client.$transaction(async (transaction) => {
        const account = await requiredAccount(transaction, input.accountId)
        const conversation = await upsertWhatsAppConversation(transaction, account, {
          externalChatId: input.externalChatId,
          customerHandle: input.recipientHandle,
          customerName: "",
          preview: input.text,
          status: "waiting",
          occurredAt: input.createdAt,
        })
        const message = await transaction.message.create({
          data: {
            tenantId: account.tenantId,
            conversationId: conversation.id,
            channelAccountId: account.id,
            channel: "whatsapp",
            direction: "outgoing",
            fromName: account.displayName,
            fromHandle: account.phoneNumber ?? "",
            toHandle: input.recipientHandle,
            originalText: input.text,
            providerMessageId: "",
            status: "pending",
            createdAt: input.createdAt,
          }
        })
        return { conversationId: conversation.id, messageId: message.id, duplicate: false }
      })
    },

    async markMessageSent(messageId, accountId, providerMessageId, sentAt) {
      const normalizedProviderMessageId = requiredOpaqueValue(providerMessageId, "providerMessageId")
      const updated = await client.message.updateMany({
        where: { id: messageId, channelAccountId: accountId, channel: "whatsapp", status: "pending" },
        data: { providerMessageId: normalizedProviderMessageId, status: "sent", sentAt },
      })
      return updated.count === 1
    },

    async markMessageFailed(messageId, accountId) {
      const updated = await client.message.updateMany({
        where: { id: messageId, channelAccountId: accountId, channel: "whatsapp", status: "pending" },
        data: { status: "failed" },
      })
      return updated.count === 1
    },

    async finalizeAccountDeletion(input) {
      validateDate(input.completedAt, "completedAt")
      return client.$transaction(async (transaction) => {
        const deletion = await transaction.whatsAppJob.findFirst({
          where: {
            id: input.jobId,
            accountId: input.accountId,
            type: "delete-session",
            status: "processing",
            lockedBy: requiredOpaqueValue(input.workerId, "workerId"),
            leaseExpiresAt: { gt: input.completedAt },
          },
        })
        if (!deletion) return false
        const cancelled = await transaction.whatsAppJob.findMany({
          where: {
            accountId: input.accountId,
            id: { not: deletion.id },
            status: { in: ["pending", "retryable"] },
          },
          select: { id: true, type: true, payload: true },
        })
        const messageIds = cancelled
          .filter((job) => job.type === "send-text")
          .map((job) => stringPayload(payloadRecord(job.payload), "messageId"))
          .filter(Boolean)
        if (messageIds.length > 0) {
          await transaction.message.updateMany({
            where: {
              id: { in: messageIds },
              channelAccountId: input.accountId,
              channel: "whatsapp",
              status: "pending",
            },
            data: { status: "failed" },
          })
        }
        if (cancelled.length > 0) {
          await transaction.whatsAppJob.updateMany({
            where: { id: { in: cancelled.map((job) => job.id) } },
            data: {
              status: "failed",
              failedAt: input.completedAt,
              lastError: "WhatsApp account deleted",
            },
          })
        }
        await transaction.whatsAppJob.update({
          where: { id: deletion.id },
          data: completedJobData(input.completedAt),
        })
        await transaction.whatsAppAccount.delete({ where: { id: input.accountId } })
        return true
      })
    },

    async updateMessageAcknowledgement(accountId, providerMessageId, status, at) {
      const normalizedProviderMessageId = providerMessageId.trim()
      if (!normalizedProviderMessageId) return false
      return client.$transaction(async (transaction) => {
        const message = await transaction.message.findFirst({
          where: {
            channelAccountId: accountId,
            channel: "whatsapp",
            providerMessageId: normalizedProviderMessageId,
            status: { in: ["provider-accepted", "sent", "delivered", "read"] },
          },
        })
        if (!message) return false
        const currentRank = MESSAGE_STATUS_RANK[message.status as keyof typeof MESSAGE_STATUS_RANK]
        const nextRank = MESSAGE_STATUS_RANK[status]
        if (currentRank !== undefined && currentRank >= nextRank) return true
        await transaction.message.update({
          where: { id: message.id },
          data: {
            status,
            ...(!message.sentAt ? { sentAt: at } : {}),
            ...(status === "read" ? { readAt: at } : {}),
          },
        })
        return true
      })
    },
  }
}

async function findWhatsAppProviderMessage(
  client: Pick<PrismaClient, "message">,
  accountId: string,
  providerMessageId: string,
) {
  return client.message.findFirst({
    where: {
      channelAccountId: accountId,
      channel: "whatsapp",
      providerMessageId,
    },
    select: { id: true, conversationId: true },
  })
}

async function acceptedSendFromJob(
  client: Pick<Prisma.TransactionClient, "message">,
  row: { id: string; status: string; payload: unknown },
  input: AcceptPendingWhatsAppSendInput,
): Promise<AcceptedPendingWhatsAppSend> {
  const payload = payloadRecord(row.payload)
  const conversationId = requiredOpaqueValue(stringPayload(payload, "conversationId"), "conversationId")
  const messageId = requiredOpaqueValue(stringPayload(payload, "messageId"), "messageId")
  const message = await client.message.findUnique({ where: { id: messageId } })
  if (!message || message.conversationId !== conversationId) {
    throw new Error("Manual WhatsApp receipt is unavailable")
  }
  if (input.conversationId && (input.conversationId !== conversationId
    || stringPayload(payload, "recipient") !== input.recipientHandle.trim()
    || stringPayload(payload, "text") !== input.text.trim()
    || (stringPayload(payload, "externalChatId")
      && stringPayload(payload, "externalChatId") !== input.externalChatId))) {
    throw new WhatsAppSendConflictError()
  }
  return {
    jobId: row.id,
    jobStatus: row.status as WhatsAppJobStatus,
    conversationId,
    messageId,
    messageStatus: message.status,
  }
}

function payloadRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("WhatsApp job payload is invalid")
  }
  return value as Record<string, unknown>
}

function stringPayload(payload: Record<string, unknown>, key: string): string {
  const value = payload[key]
  return typeof value === "string" ? value : ""
}

function isConcurrentInsertRace(error: unknown): boolean {
  return Boolean(error
    && typeof error === "object"
    && "code" in error
    && (error as { code?: unknown }).code === "P2002")
}

function accountActorWhere(actor: RequestActor): { tenantId: string; ownerUserId?: string } {
  return actor.role === "admin"
    ? { tenantId: actor.tenantId }
    : { tenantId: actor.tenantId, ownerUserId: actor.userId }
}

function accountLifecycleData(input: UpdateWhatsAppAccountInput) {
  return {
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.phoneNumber !== undefined ? { phoneNumber: input.phoneNumber } : {}),
    ...(input.displayName !== undefined ? { displayName: input.displayName.trim() } : {}),
    ...(input.lastConnectedAt !== undefined ? { lastConnectedAt: input.lastConnectedAt } : {}),
    ...(input.lastDisconnectedAt !== undefined ? { lastDisconnectedAt: input.lastDisconnectedAt } : {}),
    ...(input.lastActivityAt !== undefined ? { lastActivityAt: input.lastActivityAt } : {}),
    ...(input.lastError !== undefined ? { lastError: input.lastError } : {}),
    ...(input.authAttemptStartedAt !== undefined ? { authAttemptStartedAt: input.authAttemptStartedAt } : {}),
    ...(input.authAttemptExpiresAt !== undefined ? { authAttemptExpiresAt: input.authAttemptExpiresAt } : {}),
    ...(input.reconnectAllowedAt !== undefined ? { reconnectAllowedAt: input.reconnectAllowedAt } : {}),
    ...(input.consecutiveAuthFailures !== undefined
      ? { consecutiveAuthFailures: input.consecutiveAuthFailures }
      : {}),
  }
}

function deletionStatusFence(input: UpdateWhatsAppAccountInput) {
  return input.status !== undefined && input.status !== "deleting"
    ? { status: { not: "deleting" } }
    : {}
}

async function fenceAccountForNewWork(
  transaction: Prisma.TransactionClient,
  accountId: string,
  actor?: RequestActor,
): Promise<boolean> {
  const normalizedAccountId = requiredOpaqueValue(accountId, "accountId")
  const rows = actor
    ? await transaction.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        UPDATE "WhatsAppAccount"
        SET "updatedAt" = "updatedAt"
        WHERE "id" = ${normalizedAccountId}
          AND "tenantId" = ${actor.tenantId}
          AND "ownerUserId" = ${actor.userId}
          AND "status" <> 'deleting'
        RETURNING "id"
      `)
    : await transaction.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        UPDATE "WhatsAppAccount"
        SET "updatedAt" = "updatedAt"
        WHERE "id" = ${normalizedAccountId}
          AND "status" <> 'deleting'
        RETURNING "id"
      `)
  return rows.length === 1
}

function completedJobData(completedAt: Date) {
  return {
    status: "completed",
    completedAt,
    lockedAt: null,
    leaseExpiresAt: null,
    lockedBy: null,
    lastError: null,
  }
}

function failedManualReviewJobData(failedAt: Date) {
  return {
    status: "failed",
    failedAt,
    lockedAt: null,
    leaseExpiresAt: null,
    lockedBy: null,
    lastError: "WhatsApp send requires manual review",
  }
}

function acceptedMessageStatus(status: string): boolean {
  return status === "provider-accepted" || sentMessageStatus(status)
}

function sentMessageStatus(status: string): boolean {
  return status === "sent" || status === "delivered" || status === "read"
}

function validateDate(value: Date, name: string): void {
  if (Number.isNaN(value.getTime())) throw new Error(`${name} must be a valid date`)
}

function validateClaim(input: ClaimWhatsAppWorkInput): void {
  requiredOpaqueValue(input.workerId, "workerId")
  positiveInteger(input.leaseDurationMs, "leaseDurationMs")
  if (Number.isNaN(input.now.getTime())) throw new Error("now must be a valid date")
}

function requiredOpaqueValue(value: string, name: string): string {
  const normalized = value.trim()
  if (!normalized) throw new Error(`${name} must not be empty`)
  return normalized
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`)
  return value
}

type AccountClient = Pick<Prisma.TransactionClient, "whatsAppAccount">

async function requiredAccount(client: AccountClient, accountId: string) {
  const account = await client.whatsAppAccount.findUnique({ where: { id: accountId } })
  if (!account) throw new Error("WhatsApp account not found")
  return account
}

async function upsertWhatsAppConversation(
  transaction: Pick<PrismaClient, "conversation">,
  account: Awaited<ReturnType<typeof requiredAccount>>,
  input: {
    externalChatId: string
    customerHandle: string
    customerName: string
    preview: string
    status: string
    occurredAt: Date
  },
) {
  const externalThreadId = requiredOpaqueValue(input.externalChatId, "externalChatId")
  const preview = input.preview.replace(/\s+/g, " ").trim().slice(0, 160)
  return transaction.conversation.upsert({
    where: {
      tenantId_channel_channelAccountId_externalThreadId: {
        tenantId: account.tenantId,
        channel: "whatsapp",
        channelAccountId: account.id,
        externalThreadId,
      },
    },
    create: {
      tenantId: account.tenantId,
      channel: "whatsapp",
      channelAccountId: account.id,
      ownerUserId: account.ownerUserId,
      externalThreadId,
      customerName: input.customerName.trim(),
      customerHandle: input.customerHandle,
      preview,
      status: input.status,
      lastMessageAt: input.occurredAt,
    },
    update: {
      ownerUserId: account.ownerUserId,
      customerName: input.customerName.trim(),
      customerHandle: input.customerHandle,
      preview,
      status: input.status,
      lastMessageAt: input.occurredAt,
    },
  })
}

interface StagedOutboundAttachment {
  fileName: string
  mimeType: string
  size: number
  storagePath: string
}

function normalizePendingAttachments(
  attachments: PendingWhatsAppAttachment[] | undefined,
): PendingWhatsAppAttachment[] {
  if (!attachments?.length) return []
  if (attachments.length > MAX_ATTACHMENT_COUNT) {
    throw new Error("WhatsApp reply has too many attachments")
  }
  return attachments.map((attachment) => {
    const fileName = requiredOpaqueValue(attachment.fileName, "attachment fileName")
    if (!attachment.content.length || attachment.content.length > MAX_ATTACHMENT_BYTES) {
      throw new Error("WhatsApp media attachment is empty or too large")
    }
    return {
      fileName,
      mimeType: attachment.mimeType.trim() || "application/octet-stream",
      content: attachment.content,
    }
  })
}

async function stageOutboundAttachments(
  store: WhatsAppAttachmentStore,
  attachments: PendingWhatsAppAttachment[],
): Promise<StagedOutboundAttachment[]> {
  const staged: StagedOutboundAttachment[] = []
  try {
    for (const attachment of attachments) {
      const stored = await store.save({ fileName: attachment.fileName, bytes: attachment.content })
      staged.push({
        fileName: attachment.fileName,
        mimeType: attachment.mimeType,
        size: attachment.content.length,
        storagePath: stored.storagePath,
      })
    }
    return staged
  } catch (error) {
    await Promise.all(staged.map((media) => store.remove(media.storagePath).catch(() => undefined)))
    throw error
  }
}

async function persistInboundAttachment(
  client: PrismaClient,
  store: WhatsAppAttachmentStore,
  tenantId: string,
  messageId: string,
  attachment: { fileName: string; mimeType: string; data: string },
): Promise<void> {
  const bytes = Buffer.from(attachment.data, "base64")
  if (!bytes.length || bytes.length > MAX_ATTACHMENT_BYTES) {
    throw new Error("WhatsApp media attachment is empty or too large")
  }
  const stored = await store.save({ fileName: attachment.fileName, bytes })
  try {
    await client.attachment.create({
      data: {
        tenantId,
        messageId,
        fileName: attachment.fileName,
        mimeType: attachment.mimeType,
        size: bytes.length,
        storagePath: stored.storagePath,
      },
    })
  } catch (error) {
    await store.remove(stored.storagePath).catch(() => undefined)
    throw error
  }
}

interface AccountRow {
  id: string
  tenantId: string
  ownerUserId: string
  sessionKey: string
  phoneNumber: string | null
  displayName: string
  status: string
  engine: string
  credentialStorageKey: string
  dailyLimit: number
  sentToday: number
  sentTodayDate: string
  lastConnectedAt: Date | null
  lastDisconnectedAt: Date | null
  lastActivityAt: Date | null
  lastError: string | null
  workerId: string | null
  workerHeartbeatAt: Date | null
  authAttemptStartedAt: Date | null
  authAttemptExpiresAt: Date | null
  reconnectAllowedAt: Date | null
  consecutiveAuthFailures: number
  createdAt: Date
  updatedAt: Date
}

function toAccountRecord(row: AccountRow): WhatsAppAccountRecord {
  return { ...row, status: row.status as WhatsAppAccountStatus }
}

interface JobRow {
  id: string
  tenantId: string
  accountId: string
  type: string
  payload: unknown
  idempotencyKey: string
  status: string
  attempts: number
  maxAttempts: number
  availableAt: Date
  lockedAt: Date | null
  leaseExpiresAt: Date | null
  lockedBy: string | null
  lastError: string | null
  completedAt: Date | null
  failedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

function toJobRecord(row: JobRow): WhatsAppJobRecord {
  return {
    ...row,
    type: row.type as WhatsAppJobType,
    status: row.status as WhatsAppJobStatus,
    payload: row.payload as WhatsAppPayload,
  }
}

interface EventRow {
  id: string
  accountId: string
  providerEventId: string
  type: string
  payload: unknown
  status: string
  attempts: number
  maxAttempts: number
  availableAt: Date
  lockedAt: Date | null
  leaseExpiresAt: Date | null
  lockedBy: string | null
  processedAt: Date | null
  lastError: string | null
  createdAt: Date
}

function toEventRecord(row: EventRow): WhatsAppEventRecord {
  return {
    ...row,
    type: row.type as WhatsAppEventType,
    status: row.status as WhatsAppEventStatus,
    payload: row.payload as WhatsAppPayload,
  }
}
