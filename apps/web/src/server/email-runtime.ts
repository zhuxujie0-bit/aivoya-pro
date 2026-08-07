import {
  createEmailServerContext,
  handleEmailApiRequest,
  isEmailApiPath as isOutboundEmailApiPath,
  type EmailRepository,
  type EmailServerEnv,
  type EmailTransportFactory,
} from "./email-api"
import {
  handleInboundEmailApiRequest,
  isInboundEmailApiPath,
  type InboundEmailSyncStatus,
} from "./inbound-email-api"
import type { InboundAiEnv } from "./inbound-email-ai"
import { generateConversationDraft } from "./inbound-email-draft"
import { createImapTransport } from "./inbound-email-imap"
import {
  createFileSystemWhatsAppAttachmentStore,
  defaultLinkedInAttachmentRoot,
  defaultWhatsAppAttachmentRoot,
} from "./attachment-storage"
import { prisma as defaultPrisma } from "./db"
import type { ConversationDraftRepository } from "./inbound-email-prisma-repository"
import { createPrismaLeadScoreRepository } from "./crm/lead-score-prisma-repository"
import { createPrismaEmailClassificationRepository } from "./email/email-classification-prisma-repository"
import type { EmailClassificationRepository } from "./email/email-classification-repository"
import {
  processSalesEmail,
  type LeadScoreJobQueue,
  type SalesEmailProcessingResult,
} from "./email/sales-email-processing"
import type { ParsedInboundEmail } from "./inbound-email-message"
import {
  syncInboundEmail,
  type EmailSyncSummary,
  type ImapTransport,
  type SyncInboundEmailRepository,
} from "./inbound-email-sync"
import type { ChannelAccountRecord } from "./email-service"
import type { WhatsAppConversationReplyRepository } from "./conversation-transport"
import {
  createDevelopmentActorResolver,
  developmentActorFromEnv,
  type ActorResolver,
  type DevelopmentActorEnv,
} from "./request-actor"
import {
  createWhatsAppRuntime,
  isWhatsAppApiPath,
  type WhatsAppRuntime,
} from "./whatsapp-runtime"
import { createPrismaWhatsAppRepository } from "./whatsapp-prisma-repository"
import {
  cleanupUniboxRolloutData,
  createPrismaUniboxBackfill,
  type UniboxBackfill,
  type UniboxBackfillBatchResult,
} from "./email/unibox-backfill"

export interface EmailRuntimeEnv extends EmailServerEnv, InboundAiEnv, DevelopmentActorEnv {
  IMAP_SYNC_INTERVAL_SECONDS?: string
  WHATSAPP_WORKER_HEARTBEAT_STALE_AFTER_MS?: number
}

export interface EmailRuntimeOptions {
  env?: EmailRuntimeEnv
  now?: () => Date
  repository?: EmailRepository
  inboundRepository?: ConversationDraftRepository
  transportFactory?: EmailTransportFactory
  imapTransport?: ImapTransport
  syncAccount?: (account: ChannelAccountRecord) => Promise<EmailSyncSummary>
  linkedinReply?: (conversationId: string, request: Request) => Promise<Response>
  actorResolver?: ActorResolver
  whatsappRuntime?: Pick<WhatsAppRuntime, "handle">
  whatsappRepository?: WhatsAppConversationReplyRepository
  classificationRepository?: EmailClassificationRepository
  scoreRepository?: LeadScoreJobQueue
  processEmail?: (input: {
    tenantId: string
    channelAccountId: string
    message: ParsedInboundEmail
  }) => Promise<SalesEmailProcessingResult>
  enableRolloutJobs?: boolean
  backfill?: UniboxBackfill
  rolloutCleanup?: () => Promise<unknown>
}

export interface EmailRuntime {
  handle(request: Request): Promise<Response>
  start(): void
  stop(): Promise<void>
  maintenanceNow(): Promise<number>
  rolloutMaintenanceNow(): Promise<unknown>
  backfillNow(): Promise<UniboxBackfillBatchResult>
  syncNow(): Promise<EmailSyncSummary[]>
}

export function createEmailRuntime(options: EmailRuntimeOptions = {}): EmailRuntime {
  const now = options.now ?? (() => new Date())
  const env = options.env ?? {}
  const inboundRepository = options.inboundRepository
  const actorResolver = options.actorResolver ?? createDevelopmentActorResolver(env)
  const defaultWhatsAppRepository = options.whatsappRepository
    ? undefined
    : createPrismaWhatsAppRepository()
  const whatsappReplyRepository = options.whatsappRepository ?? defaultWhatsAppRepository
  const outboundContext = createEmailServerContext({
    ...options,
    ...(inboundRepository
      ? {
          conversationRepository: {
            findConversation: async (actor, conversationId) => {
              const conversation = await inboundRepository.findLiveConversation(actor, conversationId)
              if (!conversation || conversation.channel === "linkedin") return null
              return {
                id: conversation.id,
                channel: conversation.channel,
                channelAccountId: conversation.channelAccountId,
                externalThreadId: conversation.externalThreadId,
                customerHandle: conversation.customerHandle,
                customerName: conversation.customerName,
                customerCompany: conversation.customerCompany ?? "",
                subject: conversation.subject,
                canReply: conversation.canReply,
              }
            },
          },
        }
      : {}),
    ...(whatsappReplyRepository ? { whatsappRepository: whatsappReplyRepository } : {}),
  })
  const whatsappRuntime = options.whatsappRuntime ?? createWhatsAppRuntime({
    actorResolver,
    env,
    workerHeartbeatStaleAfterMs: env.WHATSAPP_WORKER_HEARTBEAT_STALE_AFTER_MS,
    ...(defaultWhatsAppRepository ? { repository: defaultWhatsAppRepository } : {}),
  })
  const classificationRepository = options.classificationRepository
    ?? createPrismaEmailClassificationRepository(defaultPrisma)
  const scoreRepository = options.scoreRepository
    ?? createPrismaLeadScoreRepository(defaultPrisma)
  const imapTransport = options.imapTransport ?? createImapTransport()
  const attachmentStore = createFileSystemWhatsAppAttachmentStore(
    defaultWhatsAppAttachmentRoot(process.env),
  )
  const linkedinAttachmentStore = createFileSystemWhatsAppAttachmentStore(
    defaultLinkedInAttachmentRoot(process.env),
  )
  const intervalMs = parseInterval(env.IMAP_SYNC_INTERVAL_SECONDS)
  const backfill = options.backfill ?? (options.enableRolloutJobs
    ? createPrismaUniboxBackfill(defaultPrisma, { now })
    : undefined)
  const rolloutCleanup = options.rolloutCleanup ?? (options.enableRolloutJobs
    ? () => cleanupUniboxRolloutData(defaultPrisma, { tenantId: "default", now: now(), limit: 100 })
    : undefined)
  let timer: ReturnType<typeof setInterval> | undefined
  let running: Promise<EmailSyncSummary[]> | undefined
  let maintenanceRunning: Promise<number> | undefined
  let rolloutMaintenanceRunning: Promise<unknown> | undefined
  let backfillRunning: Promise<UniboxBackfillBatchResult> | undefined
  let lastRunAt: string | null = null
  let lastSummaries: EmailSyncSummary[] = []
  const processEmail = options.processEmail ?? (async (messageInput: {
    tenantId: string
    channelAccountId: string
    message: ParsedInboundEmail
  }) => {
    if (!inboundRepository) throw new Error("Inbound email repository is unavailable")
    return processSalesEmail({
      ...messageInput,
      repository: inboundRepository,
      classifications: classificationRepository,
      scores: scoreRepository,
      aiEnv: env,
      modelVersion: env.OPENAI_MODEL,
      now,
      draft: async ({ tenantId, conversationId }) => {
        const actor = developmentActorFromEnv({ ...env, DEVELOPMENT_TENANT_ID: tenantId })
        let result = await generateConversationDraft({
          actor,
          conversationId,
          repository: inboundRepository,
          env,
          skipExisting: true,
        })
        if (result.status === "stale") {
          result = await generateConversationDraft({
            actor,
            conversationId,
            repository: inboundRepository,
            env,
            skipExisting: true,
          })
        }
        if (result.status === "busy" || result.status === "stale") {
          throw new Error("Inbound AI draft generation must be retried")
        }
        return result
      },
    })
  })

  const syncAccount = options.syncAccount ?? (async (account: ChannelAccountRecord) => {
    if (!inboundRepository) throw new Error("Inbound email repository is unavailable")
    return syncInboundEmail({
      tenantId: account.tenantId,
      account,
      repository: inboundRepository as SyncInboundEmailRepository,
      transport: imapTransport,
      credentialKey: env.EMAIL_CREDENTIAL_KEY,
      processEmail,
      now,
    })
  })

  const runtime: EmailRuntime = {
    async handle(request) {
      const pathname = new URL(request.url).pathname
      const replyMatch = pathname.match(/^\/api\/v1\/conversations\/([^/]+)\/reply$/)
      let replyActor: Awaited<ReturnType<ActorResolver["resolve"]>> | undefined
      if (replyMatch && request.method === "POST" && options.linkedinReply && inboundRepository) {
        replyActor = await actorResolver.resolve(request)
        const conversationId = decodeURIComponent(replyMatch[1]!)
        const conversation = await inboundRepository.findLiveConversation(replyActor, conversationId)
        if (conversation?.channel === "linkedin") return options.linkedinReply(conversationId, request)
      }
      if (isWhatsAppApiPath(pathname)) return whatsappRuntime.handle(request)
      if (isInboundEmailApiPath(pathname)) {
        const actor = await actorResolver.resolve(request)
        return handleInboundEmailApiRequest(request, {
          actor,
          actorMemberId: null,
          syncNow: runtime.syncNow,
          getStatus: (): InboundEmailSyncStatus => ({
            running: Boolean(running),
            lastRunAt,
            summaries: lastSummaries,
          }),
          listConversations: (requestActor, category) => inboundRepository
            ? category === "all_valid"
              ? inboundRepository.listLiveConversations(requestActor)
              : inboundRepository.listLiveConversations(requestActor, category)
            : Promise.resolve([]),
          countConversations: (requestActor) => inboundRepository?.countLiveConversations?.(requestActor)
            ?? Promise.resolve({ all_valid: 0, customer_buyer: 0, qualified_prospect: 0, uncertain: 0 }),
          listFilteredEmail: (input) => classificationRepository.listFiltered(input),
          queueRestore: (input) => classificationRepository.queueRestore(input),
          reclassifyConversation: async (input) => {
            if (!inboundRepository) throw new Error("Inbound email repository is unavailable")
            return inboundRepository.reclassifyConversation(input)
          },
          readAttachment: async (requestActor, attachmentId) => {
            const row = await defaultPrisma.attachment.findFirst({
              where: { id: attachmentId, tenantId: requestActor.tenantId },
            })
            if (!row?.storagePath) return null
            // Attachment storagePaths are relative to each channel's root; try both.
            const bytes = await attachmentStore.read(row.storagePath)
              ?? await linkedinAttachmentStore.read(row.storagePath)
            if (!bytes) return null
            return { fileName: row.fileName, mimeType: row.mimeType, bytes }
          },
          generateDraft: (requestActor, conversationId) => inboundRepository
            ? generateConversationDraft({
                actor: requestActor,
                conversationId,
                repository: inboundRepository,
                env,
              })
            : Promise.resolve({ status: "unavailable" }),
        })
      }
      const actor = /^\/api\/v1\/conversations\/[^/]+\/reply$/.test(pathname)
        ? replyActor ?? await actorResolver.resolve(request)
        : undefined
      return handleEmailApiRequest(request, outboundContext, actor)
    },

    start() {
      if (timer) return
      if (rolloutCleanup) void runtime.rolloutMaintenanceNow().catch(() => undefined)
      else void runtime.maintenanceNow().catch(() => undefined)
      if (backfill) void runtime.backfillNow().catch(() => undefined)
      timer = setInterval(() => {
        if (rolloutCleanup) void runtime.rolloutMaintenanceNow().catch(() => undefined)
        else void runtime.maintenanceNow().catch(() => undefined)
        if (backfill) void runtime.backfillNow().catch(() => undefined)
        void runtime.syncNow()
      }, intervalMs)
      timer.unref?.()
    },

    async stop() {
      if (timer) clearInterval(timer)
      timer = undefined
      await Promise.all([
        running?.catch(() => undefined),
        maintenanceRunning?.catch(() => undefined),
        rolloutMaintenanceRunning?.catch(() => undefined),
        backfillRunning?.catch(() => undefined),
      ])
    },

    maintenanceNow() {
      if (maintenanceRunning) return maintenanceRunning
      maintenanceRunning = (async () => {
        if (!inboundRepository) return 0
        return inboundRepository.cleanupExpiredFiltered("default")
      })().finally(() => {
        maintenanceRunning = undefined
      })
      return maintenanceRunning
    },

    rolloutMaintenanceNow() {
      if (!rolloutCleanup) return Promise.resolve(undefined)
      if (rolloutMaintenanceRunning) return rolloutMaintenanceRunning
      rolloutMaintenanceRunning = rolloutCleanup().finally(() => {
        rolloutMaintenanceRunning = undefined
      })
      return rolloutMaintenanceRunning
    },

    backfillNow() {
      if (!backfill) {
        return Promise.resolve({
          processed: 0,
          cursor: null,
          failedConversationId: null,
          done: true,
        })
      }
      if (backfillRunning) return backfillRunning
      backfillRunning = backfill.runBatch({
        tenantId: "default",
        cursor: null,
        limit: 50,
      }).finally(() => {
        backfillRunning = undefined
      })
      return backfillRunning
    },

    syncNow() {
      if (running) return running
      running = (async () => {
        if (!inboundRepository) return []
        const accounts = await inboundRepository.listSyncableAccounts("default")
        const summaries: EmailSyncSummary[] = []
        for (const account of accounts) summaries.push(await syncAccount(account))
        lastRunAt = now().toISOString()
        lastSummaries = summaries
        return summaries
      })().finally(() => {
        running = undefined
      })
      return running
    },
  }

  return runtime
}

export function isEmailApiPath(pathname: string): boolean {
  return isOutboundEmailApiPath(pathname) || isInboundEmailApiPath(pathname) || isWhatsAppApiPath(pathname)
}

function parseInterval(value: string | undefined): number {
  const seconds = Number.parseInt(value ?? "60", 10)
  return Number.isFinite(seconds) && seconds >= 5 ? seconds * 1000 : 60_000
}
