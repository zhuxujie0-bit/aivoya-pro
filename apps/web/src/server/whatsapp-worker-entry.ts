import "dotenv/config"

import { spawn } from "node:child_process"
import { hostname } from "node:os"
import { pathToFileURL } from "node:url"
import { resolve } from "node:path"

import { createPrismaInboundEmailRepository } from "./inbound-email-prisma-repository"
import { createFileSystemWhatsAppAttachmentStore } from "./attachment-storage"
import {
  createPrismaWhatsAppRepository,
  type WhatsAppWorkerRepository,
} from "./whatsapp-prisma-repository"
import {
  createFileSystemWhatsAppCredentialStore,
  createWhatsAppSessionManager,
  type WhatsAppSessionManager,
} from "./whatsapp-session-manager"
import { createWhatsAppWebJsEngine } from "./whatsapp-webjs-engine"
import { createWhatsAppEvidenceDraftAdapter } from "./whatsapp-message"
import { createWhatsAppWorker, type WhatsAppWorker } from "./whatsapp-worker"
import type { WhatsAppAccountRecord, WhatsAppRepository } from "./whatsapp-types"
import type { InboundAiEnv } from "./inbound-email-ai"

export type WhatsAppWorkerEnvironment = Record<string, string | undefined> & {
  NODE_ENV?: string
  DATABASE_URL?: string
  WHATSAPP_API_AUTH_MODE?: string
  WHATSAPP_SESSION_ROOT?: string
  WHATSAPP_WORKER_ID?: string
  WHATSAPP_POLL_INTERVAL_MS?: string
  WHATSAPP_LEASE_DURATION_MS?: string
  WHATSAPP_HEARTBEAT_INTERVAL_SECONDS?: string
  WHATSAPP_HEARTBEAT_STALE_AFTER_SECONDS?: string
  WHATSAPP_BROWSER_EXECUTABLE_PATH?: string
  WHATSAPP_BROWSER_HEADLESS?: string
  WHATSAPP_BROWSER_ARGS?: string
  WHATSAPP_MAX_TEXT_LENGTH?: string
  WHATSAPP_DAILY_SEND_LIMIT?: string
  WHATSAPP_SHORT_WINDOW_LIMIT?: string
  WHATSAPP_SHORT_WINDOW_MS?: string
  WHATSAPP_MIN_SEND_DELAY_MS?: string
  WHATSAPP_MAX_SEND_DELAY_MS?: string
  WHATSAPP_MAX_JOB_ATTEMPTS?: string
  WHATSAPP_MAX_EVENT_ATTEMPTS?: string
  WHATSAPP_ATTACHMENT_ROOT?: string
}

export interface WhatsAppWorkerConfiguration {
  workerId: string
  sessionRoot: string
  heartbeatIntervalMs: number
  heartbeatStaleAfterMs: number
  policy: {
    pollIntervalMs: number
    leaseDurationMs: number
    maxTextLength: number
    dailySendLimit: number
    shortWindowLimit: number
    shortWindowMs: number
    minSendDelayMs: number
    maxSendDelayMs: number
    maxJobAttempts: number
    maxEventAttempts: number
  }
}

type WorkerRepository = WhatsAppRepository & WhatsAppWorkerRepository
type ActiveSessionAccount = Pick<WhatsAppAccountRecord, "id" | "sessionKey" | "credentialStorageKey">

export interface WhatsAppWorkerSignals {
  on(signal: "SIGTERM" | "SIGINT", listener: () => void): void
  off(signal: "SIGTERM" | "SIGINT", listener: () => void): void
}

export interface WhatsAppWorkerTimers {
  setInterval(listener: () => void, milliseconds: number): ReturnType<typeof setInterval>
  clearInterval(timer: ReturnType<typeof setInterval>): void
}

export interface WhatsAppWorkerEntrypoint {
  stop(): Promise<void>
  health(): {
    state: "starting" | "running" | "degraded" | "stopped"
    workerId: string
    activeSessions: number
  }
}

export interface WhatsAppBrowserVersionProbe {
  exitCode: number | null
  output: string
  timedOut: boolean
}

export function assertWhatsAppApiServeConfiguration(env: Pick<WhatsAppWorkerEnvironment, "NODE_ENV" | "DATABASE_URL" | "WHATSAPP_API_AUTH_MODE">): void {
  if (env.NODE_ENV?.trim() !== "production") return
  required(env.DATABASE_URL, "DATABASE_URL")
  if (env.WHATSAPP_API_AUTH_MODE?.trim() !== "authenticated") {
    throw new Error("WHATSAPP_API_AUTH_MODE must be authenticated in production")
  }
}

export async function validateWhatsAppWorkerConfiguration(
  env: WhatsAppWorkerEnvironment,
  dependencies: {
    browserVersionProbe?: (path: string) => Promise<WhatsAppBrowserVersionProbe>
    nodeVersion?: string
  } = {},
): Promise<WhatsAppWorkerConfiguration> {
  const production = env.NODE_ENV?.trim() === "production"
  const databaseUrl = required(env.DATABASE_URL, "DATABASE_URL")
  void databaseUrl
  const sessionRoot = required(env.WHATSAPP_SESSION_ROOT, "WHATSAPP_SESSION_ROOT")
  const browserPath = env.WHATSAPP_BROWSER_EXECUTABLE_PATH?.trim()

  if (production) {
    assertWhatsAppApiServeConfiguration(env)
    if (!browserPath) throw new Error("WHATSAPP_BROWSER_EXECUTABLE_PATH is required in production")
    if (env.WHATSAPP_BROWSER_HEADLESS !== undefined
      && !["true", "false"].includes(env.WHATSAPP_BROWSER_HEADLESS.trim().toLowerCase())) {
      throw new Error("WHATSAPP_BROWSER_HEADLESS must be true or false")
    }
    const probe = dependencies.browserVersionProbe ?? probeWhatsAppBrowserVersion
    if (!usableBrowser(await probe(browserPath))) {
      throw new Error("WHATSAPP_BROWSER_EXECUTABLE_PATH must reference an executable browser")
    }
    if (!/^20\./.test(dependencies.nodeVersion ?? process.versions.node)) {
      throw new Error("WhatsApp worker requires Node.js 20.x")
    }
  }

  const heartbeat = parseWhatsAppHeartbeatConfiguration(env)

  return {
    workerId: env.WHATSAPP_WORKER_ID?.trim() || `whatsapp-${hostname()}`,
    sessionRoot,
    ...heartbeat,
    policy: {
      pollIntervalMs: positive(env.WHATSAPP_POLL_INTERVAL_MS, 1_000, "WHATSAPP_POLL_INTERVAL_MS"),
      leaseDurationMs: positive(env.WHATSAPP_LEASE_DURATION_MS, 30_000, "WHATSAPP_LEASE_DURATION_MS"),
      maxTextLength: positive(env.WHATSAPP_MAX_TEXT_LENGTH, 4_096, "WHATSAPP_MAX_TEXT_LENGTH"),
      dailySendLimit: positive(env.WHATSAPP_DAILY_SEND_LIMIT, 30, "WHATSAPP_DAILY_SEND_LIMIT"),
      shortWindowLimit: positive(env.WHATSAPP_SHORT_WINDOW_LIMIT, 3, "WHATSAPP_SHORT_WINDOW_LIMIT"),
      shortWindowMs: positive(env.WHATSAPP_SHORT_WINDOW_MS, 60_000, "WHATSAPP_SHORT_WINDOW_MS"),
      minSendDelayMs: nonNegative(env.WHATSAPP_MIN_SEND_DELAY_MS, 2_000, "WHATSAPP_MIN_SEND_DELAY_MS"),
      maxSendDelayMs: nonNegative(env.WHATSAPP_MAX_SEND_DELAY_MS, 5_000, "WHATSAPP_MAX_SEND_DELAY_MS"),
      maxJobAttempts: positive(env.WHATSAPP_MAX_JOB_ATTEMPTS, 5, "WHATSAPP_MAX_JOB_ATTEMPTS"),
      maxEventAttempts: positive(env.WHATSAPP_MAX_EVENT_ATTEMPTS, 5, "WHATSAPP_MAX_EVENT_ATTEMPTS"),
    },
  }
}

export function parseWhatsAppHeartbeatConfiguration(
  env: Pick<WhatsAppWorkerEnvironment, "WHATSAPP_HEARTBEAT_INTERVAL_SECONDS" | "WHATSAPP_HEARTBEAT_STALE_AFTER_SECONDS">,
): Pick<WhatsAppWorkerConfiguration, "heartbeatIntervalMs" | "heartbeatStaleAfterMs"> {
  const heartbeatIntervalMs = milliseconds(env.WHATSAPP_HEARTBEAT_INTERVAL_SECONDS, 30, "WHATSAPP_HEARTBEAT_INTERVAL_SECONDS")
  const heartbeatStaleAfterMs = milliseconds(
    env.WHATSAPP_HEARTBEAT_STALE_AFTER_SECONDS,
    90,
    "WHATSAPP_HEARTBEAT_STALE_AFTER_SECONDS",
  )
  if (heartbeatStaleAfterMs < heartbeatIntervalMs * 3) {
    throw new Error("WHATSAPP_HEARTBEAT_STALE_AFTER_SECONDS must be at least three heartbeat intervals")
  }
  return { heartbeatIntervalMs, heartbeatStaleAfterMs }
}

export async function startWhatsAppWorker(options: {
  env?: WhatsAppWorkerEnvironment
  repository?: WorkerRepository
  sessions?: WhatsAppSessionManager
  createWorker?: (input: {
    workerId: string
    repository: WorkerRepository
    sessions: WhatsAppSessionManager
    policy: WhatsAppWorkerConfiguration["policy"]
  }) => WhatsAppWorker
  signals?: WhatsAppWorkerSignals
  timers?: WhatsAppWorkerTimers
  now?: () => Date
} = {}): Promise<WhatsAppWorkerEntrypoint> {
  const env = options.env ?? process.env
  const configuration = await validateWhatsAppWorkerConfiguration(env)
  const attachmentRoot = env.WHATSAPP_ATTACHMENT_ROOT?.trim()
    || resolve(configuration.sessionRoot, "attachments")
  const repository = options.repository ?? createPrismaWhatsAppRepository(undefined, {
    attachmentStore: createFileSystemWhatsAppAttachmentStore(attachmentRoot),
  })
  const baseSessions = options.sessions ?? createDefaultSessions(repository, configuration.sessionRoot, env)
  const activeSessions = new Map<string, ActiveSessionAccount>()
  const sessions = trackedSessions(baseSessions, activeSessions)
  const worker = (options.createWorker ?? createDefaultWorker)({
    workerId: configuration.workerId,
    repository,
    sessions,
    policy: configuration.policy,
  })
  const signals = options.signals ?? process
  const timers = options.timers ?? globalTimers
  const now = options.now ?? (() => new Date())
  let running = true
  let stopTask: Promise<void> | undefined
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined

  const refreshHeartbeats = async () => {
    if (!running || worker.health().state !== "healthy") return
    await Promise.all([...activeSessions.values()].map(async (account) => {
      await repository.recordHeartbeat(account.id, configuration.workerId, now()).catch(() => undefined)
    }))
  }

  const onTermination = () => { void stop() }
  signals.on("SIGTERM", onTermination)
  signals.on("SIGINT", onTermination)

  await repository.interruptAuthenticationAttempts(now())
  if (running) {
    for (const account of await repository.listRecoveryAccounts()) {
      if (!running) break
      if (account.status !== "connected") continue
      try {
        await sessions.start(sessionAccount(account))
        if (!running) {
          await sessions.stop(account.sessionKey).catch(() => undefined)
          continue
        }
      } catch {
        // Session lifecycle already persists a sanitized account error; do not leak browser details here.
      }
    }
  }

  if (running) {
    await Promise.allSettled([worker.processNextJob(), worker.processNextEvent()])
    await refreshHeartbeats()
  }
  if (running) {
    worker.start()
    heartbeatTimer = timers.setInterval(() => { void refreshHeartbeats() }, configuration.heartbeatIntervalMs)
  }

  async function stop(): Promise<void> {
    if (stopTask) return stopTask
    stopTask = (async () => {
      running = false
      if (heartbeatTimer) timers.clearInterval(heartbeatTimer)
      signals.off("SIGTERM", onTermination)
      signals.off("SIGINT", onTermination)
      await worker.stop()
      for (const sessionKey of [...activeSessions.keys()]) {
        await sessions.stop(sessionKey).catch(() => undefined)
      }
    })()
    return stopTask
  }

  return {
    stop,
    health: () => {
      const loopState = worker.health().state
      return {
        state: !running ? "stopped" : loopState === "healthy" ? "running" : loopState,
        workerId: configuration.workerId,
        activeSessions: activeSessions.size,
      }
    },
  }
}

export function describeWhatsAppWorkerHeartbeat<T extends { workerHeartbeatAt: Date | null }>(
  account: T,
  now: Date,
  staleAfterMs: number,
): { state: "healthy" | "degraded" | "stale" | "unknown"; heartbeatAt: string | null } {
  if (!Number.isSafeInteger(staleAfterMs) || staleAfterMs <= 0) throw new Error("staleAfterMs must be a positive integer")
  const heartbeatAt = account.workerHeartbeatAt
  if (!heartbeatAt) return { state: "unknown", heartbeatAt: null }
  const ageMs = Math.max(0, now.getTime() - heartbeatAt.getTime())
  return {
    state: ageMs > staleAfterMs
      ? "stale"
      : ageMs > Math.floor(staleAfterMs / 3)
        ? "degraded"
        : "healthy",
    heartbeatAt: heartbeatAt.toISOString(),
  }
}

function createDefaultSessions(
  repository: WorkerRepository,
  sessionRoot: string,
  env: WhatsAppWorkerEnvironment,
): WhatsAppSessionManager {
  return createWhatsAppSessionManager({
    repository,
    credentialStore: createFileSystemWhatsAppCredentialStore(sessionRoot),
    engineFactory: ({ sessionKey, credentialPath }) => createWhatsAppWebJsEngine({
      sessionKey,
      credentialPath,
      env,
    }),
  })
}

function createDefaultWorker(input: {
  workerId: string
  repository: WorkerRepository
  sessions: WhatsAppSessionManager
  policy: WhatsAppWorkerConfiguration["policy"]
}): WhatsAppWorker {
  return createWhatsAppWorker({
    workerId: input.workerId,
    repository: input.repository,
    sessions: input.sessions,
    drafts: createWhatsAppEvidenceDraftAdapter({
      repository: createPrismaInboundEmailRepository(),
      env: process.env as InboundAiEnv,
    }),
    policy: input.policy,
  })
}

function trackedSessions(
  sessions: WhatsAppSessionManager,
  activeSessions: Map<string, ActiveSessionAccount>,
): WhatsAppSessionManager {
  return {
    async start(account, options) {
      await sessions.start(account, options)
      activeSessions.set(account.sessionKey, account)
    },
    async stop(sessionKey) {
      await sessions.stop(sessionKey)
      activeSessions.delete(sessionKey)
    },
    async delete(account) {
      await sessions.delete(account)
      activeSessions.delete(account.sessionKey)
    },
    async sendText(sessionKey, recipient, text) {
      return sessions.sendText(sessionKey, recipient, text)
    },
    async sendMedia(sessionKey, recipient, media, caption) {
      return sessions.sendMedia(sessionKey, recipient, media, caption)
    },
    async getState(sessionKey) {
      return sessions.getState(sessionKey)
    },
  }
}

function sessionAccount(account: WhatsAppAccountRecord) {
  return {
    id: account.id,
    sessionKey: account.sessionKey,
    credentialStorageKey: account.credentialStorageKey,
    authAttemptStartedAt: account.authAttemptStartedAt,
    authAttemptExpiresAt: account.authAttemptExpiresAt,
  }
}

function required(value: string | undefined, name: string): string {
  const normalized = value?.trim()
  if (!normalized) throw new Error(`${name} is required`)
  return normalized
}

function positive(value: string | undefined, fallback: number, name: string): number {
  return integer(value, fallback, name, false)
}

function nonNegative(value: string | undefined, fallback: number, name: string): number {
  return integer(value, fallback, name, true)
}

function milliseconds(value: string | undefined, fallbackSeconds: number, name: string): number {
  return positive(value, fallbackSeconds, name) * 1_000
}

function integer(value: string | undefined, fallback: number, name: string, zeroAllowed: boolean): number {
  if (value === undefined) return fallback
  if (!/^(?:0|[1-9]\d*)$/.test(value)) throw new Error(`${name} must be an integer`)
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < (zeroAllowed ? 0 : 1)) {
    throw new Error(`${name} must be ${zeroAllowed ? "a non-negative" : "a positive"} integer`)
  }
  return parsed
}

function usableBrowser(probe: WhatsAppBrowserVersionProbe): boolean {
  return !probe.timedOut
    && probe.exitCode === 0
    && /\b(?:chromium|chrome|headlesschrome)\b/i.test(probe.output)
}

function probeWhatsAppBrowserVersion(path: string): Promise<WhatsAppBrowserVersionProbe> {
  return new Promise((resolveProbe) => {
    let output = ""
    let settled = false
    const finish = (result: WhatsAppBrowserVersionProbe) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      resolveProbe(result)
    }
    let child
    try {
      child = spawn(path, ["--version"], { stdio: ["ignore", "pipe", "pipe"] })
    } catch {
      resolveProbe({ exitCode: null, output: "", timedOut: false })
      return
    }
    const append = (chunk: Buffer) => {
      if (output.length < 8_192) output += chunk.toString("utf8").slice(0, 8_192 - output.length)
    }
    child.stdout?.on("data", append)
    child.stderr?.on("data", append)
    child.once("error", () => finish({ exitCode: null, output: "", timedOut: false }))
    child.once("close", (exitCode) => finish({ exitCode, output, timedOut: false }))
    const timeout = setTimeout(() => {
      child.kill()
      finish({ exitCode: null, output: "", timedOut: true })
    }, 5_000)
  })
}

const globalTimers: WhatsAppWorkerTimers = {
  setInterval: (listener, milliseconds) => setInterval(listener, milliseconds),
  clearInterval: (timer) => clearInterval(timer),
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  void startWhatsAppWorker().catch(() => {
    process.stderr.write("WhatsApp worker failed to start. Check the deployment configuration and worker logs.\n")
    process.exitCode = 1
  })
}
