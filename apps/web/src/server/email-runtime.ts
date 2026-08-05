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
import type { InboundEmailRepository } from "./inbound-email-prisma-repository"
import {
  syncInboundEmail,
  type EmailSyncSummary,
  type ImapTransport,
  type SyncInboundEmailRepository,
} from "./inbound-email-sync"
import type { ChannelAccountRecord } from "./email-service"

export interface EmailRuntimeEnv extends EmailServerEnv, InboundAiEnv {
  IMAP_SYNC_INTERVAL_SECONDS?: string
}

export interface EmailRuntimeOptions {
  env?: EmailRuntimeEnv
  now?: () => Date
  repository?: EmailRepository
  inboundRepository?: InboundEmailRepository
  transportFactory?: EmailTransportFactory
  imapTransport?: ImapTransport
  syncAccount?: (account: ChannelAccountRecord) => Promise<EmailSyncSummary>
  linkedinReply?: (conversationId: string, request: Request) => Promise<Response>
}

export interface EmailRuntime {
  handle(request: Request): Promise<Response>
  start(): void
  stop(): Promise<void>
  syncNow(): Promise<EmailSyncSummary[]>
}

export function createEmailRuntime(options: EmailRuntimeOptions = {}): EmailRuntime {
  const now = options.now ?? (() => new Date())
  const env = options.env ?? {}
  const outboundContext = createEmailServerContext(options)
  const inboundRepository = options.inboundRepository
  const imapTransport = options.imapTransport ?? createImapTransport()
  const intervalMs = parseInterval(env.IMAP_SYNC_INTERVAL_SECONDS)
  let timer: ReturnType<typeof setInterval> | undefined
  let running: Promise<EmailSyncSummary[]> | undefined
  let lastRunAt: string | null = null
  let lastSummaries: EmailSyncSummary[] = []

  const syncAccount = options.syncAccount ?? (async (account: ChannelAccountRecord) => {
    if (!inboundRepository) throw new Error("Inbound email repository is unavailable")
    return syncInboundEmail({
      tenantId: account.tenantId,
      account,
      repository: inboundRepository as SyncInboundEmailRepository,
      transport: imapTransport,
      credentialKey: env.EMAIL_CREDENTIAL_KEY,
      aiEnv: env,
      now,
    })
  })

  const runtime: EmailRuntime = {
    async handle(request) {
      const pathname = new URL(request.url).pathname
      const replyMatch = pathname.match(/^\/api\/v1\/conversations\/([^/]+)\/reply$/)
      if (replyMatch && request.method === "POST" && options.linkedinReply && inboundRepository) {
        const channel = await inboundRepository.getConversationChannel(decodeURIComponent(replyMatch[1]!))
        if (channel === "linkedin") return options.linkedinReply(decodeURIComponent(replyMatch[1]!), request)
      }
      if (isInboundEmailApiPath(pathname)) {
        return handleInboundEmailApiRequest(request, {
          tenantId: "default",
          syncNow: runtime.syncNow,
          getStatus: (): InboundEmailSyncStatus => ({
            running: Boolean(running),
            lastRunAt,
            summaries: lastSummaries,
          }),
          listConversations: (tenantId) => inboundRepository?.listLiveConversations(tenantId) ?? Promise.resolve([]),
          generateDraft: (conversationId) => inboundRepository
            ? generateConversationDraft({
                tenantId: "default",
                conversationId,
                repository: inboundRepository,
                env,
              })
            : Promise.resolve({ status: "unavailable" }),
        })
      }
      return handleEmailApiRequest(request, outboundContext)
    },

    start() {
      if (timer) return
      timer = setInterval(() => {
        void runtime.syncNow()
      }, intervalMs)
      timer.unref?.()
    },

    async stop() {
      if (timer) clearInterval(timer)
      timer = undefined
      await running?.catch(() => undefined)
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
  return isOutboundEmailApiPath(pathname) || isInboundEmailApiPath(pathname)
}

function parseInterval(value: string | undefined): number {
  const seconds = Number.parseInt(value ?? "60", 10)
  return Number.isFinite(seconds) && seconds >= 5 ? seconds * 1000 : 60_000
}
