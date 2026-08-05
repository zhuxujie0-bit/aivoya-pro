import {
  createInMemoryLinkedInRepository,
  createLinkedInServerContext,
  handleLinkedInApiRequest,
  handleLinkedInConversationReply,
  isLinkedInApiPath,
  syncLinkedInConversations,
  type LinkedInRepository,
} from "./linkedin-api"
import { createLinkedInProvider, LinkedInProviderError, type LinkedInProviderEnv } from "./linkedin-provider"
import { createFileSystemWhatsAppAttachmentStore, defaultLinkedInAttachmentRoot } from "./attachment-storage"
import type { SearchLeadsRepository } from "./search-leads-api"

export interface LinkedInRuntimeEnv extends LinkedInProviderEnv {
  EMAIL_CREDENTIAL_KEY?: string
  LINKEDIN_SYNC_INTERVAL_SECONDS?: string
  LINKEDIN_ATTACHMENT_ROOT?: string
}

export interface LinkedInRuntimeOptions {
  env?: LinkedInRuntimeEnv
  fetch?: typeof fetch
  now?: () => string
  repository?: LinkedInRepository
  searchLeadsRepository?: SearchLeadsRepository
}

export interface LinkedInSyncSummary {
  imported: number
  conversations: number
}

export interface LinkedInRuntime {
  handle(request: Request): Promise<Response>
  handleReply(conversationId: string, request: Request): Promise<Response>
  start(): void
  stop(): Promise<void>
  syncNow(): Promise<LinkedInSyncSummary>
}

export { isLinkedInApiPath }

export function createLinkedInRuntime(options: LinkedInRuntimeOptions = {}): LinkedInRuntime {
  const env = options.env ?? {}
  const provider = createLinkedInProvider({ env, fetch: options.fetch, ...(options.now ? { now: options.now } : {}) })
  const context = createLinkedInServerContext({
    env: { EMAIL_CREDENTIAL_KEY: env.EMAIL_CREDENTIAL_KEY },
    provider,
    repository: options.repository ?? createInMemoryLinkedInRepository(),
    attachmentStore: createFileSystemWhatsAppAttachmentStore(defaultLinkedInAttachmentRoot({ ...env })),
    ...(options.searchLeadsRepository ? { searchLeadsRepository: options.searchLeadsRepository } : {}),
    ...(options.now ? { now: options.now } : {}),
  })
  const intervalMs = parseInterval(env.LINKEDIN_SYNC_INTERVAL_SECONDS)
  let timer: ReturnType<typeof setInterval> | undefined
  let running: Promise<LinkedInSyncSummary> | undefined

  const runtime: LinkedInRuntime = {
    handle(request) {
      return handleLinkedInApiRequest(request, context)
    },

    handleReply(conversationId, request) {
      return handleLinkedInConversationReply(conversationId, request, context)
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
      running = (async (): Promise<LinkedInSyncSummary> => {
        try {
          return await syncLinkedInConversations(context)
        } catch (error) {
          // The timer must never reject — an unhandled rejection here crashes
          // the whole dev server. No account connected yet is a normal state,
          // not an error; anything else is logged for diagnosis.
          if (!(error instanceof LinkedInProviderError) || error.category !== "not_connected") {
            console.warn("[linkedin] conversation sync failed:", error instanceof Error ? error.message : error)
          }
          return { imported: 0, conversations: 0 }
        }
      })().finally(() => {
        running = undefined
      })
      return running
    },
  }

  return runtime
}

function parseInterval(value: string | undefined): number {
  const seconds = Number.parseInt(value ?? "300", 10)
  return Number.isFinite(seconds) && seconds >= 30 ? seconds * 1000 : 300_000
}
