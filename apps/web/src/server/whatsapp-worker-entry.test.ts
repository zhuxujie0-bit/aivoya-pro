import { describe, expect, it } from "vitest"

import {
  assertWhatsAppApiServeConfiguration,
  describeWhatsAppWorkerHeartbeat,
  parseWhatsAppHeartbeatConfiguration,
  startWhatsAppWorker,
  validateWhatsAppWorkerConfiguration,
} from "./whatsapp-worker-entry"
import {
  createWhatsAppSessionManager,
  type WhatsAppSessionAccount,
} from "./whatsapp-session-manager"
import type { WhatsAppAccountRecord } from "./whatsapp-types"

describe("WhatsApp worker entrypoint", () => {
  it("fails closed in production when required deployment configuration is absent", async () => {
    await expect(validateWhatsAppWorkerConfiguration({
      NODE_ENV: "production",
      WHATSAPP_API_AUTH_MODE: "authenticated",
      WHATSAPP_SESSION_ROOT: "/var/lib/aivoya/whatsapp",
      WHATSAPP_BROWSER_EXECUTABLE_PATH: "/usr/bin/chromium",
    }, { browserVersionProbe: async () => browserVersion("Chromium 124") })).rejects.toThrow("DATABASE_URL")

    await expect(validateWhatsAppWorkerConfiguration({
      NODE_ENV: "production",
      DATABASE_URL: "file:/var/lib/aivoya/aivoya.db",
      WHATSAPP_SESSION_ROOT: "/var/lib/aivoya/whatsapp",
      WHATSAPP_BROWSER_EXECUTABLE_PATH: "/usr/bin/chromium",
    }, { browserVersionProbe: async () => browserVersion("Chromium 124") })).rejects.toThrow("WHATSAPP_API_AUTH_MODE")

    await expect(validateWhatsAppWorkerConfiguration({
      NODE_ENV: "production",
      DATABASE_URL: "file:/var/lib/aivoya/aivoya.db",
      WHATSAPP_API_AUTH_MODE: "authenticated",
      WHATSAPP_BROWSER_EXECUTABLE_PATH: "/usr/bin/chromium",
    }, { browserVersionProbe: async () => browserVersion("Chromium 124") })).rejects.toThrow("WHATSAPP_SESSION_ROOT")

    await expect(validateWhatsAppWorkerConfiguration({
      NODE_ENV: "production",
      DATABASE_URL: "file:/var/lib/aivoya/aivoya.db",
      WHATSAPP_API_AUTH_MODE: "authenticated",
      WHATSAPP_SESSION_ROOT: "/var/lib/aivoya/whatsapp",
      WHATSAPP_BROWSER_EXECUTABLE_PATH: "/not-a-browser",
    }, { browserVersionProbe: async () => ({ exitCode: 0, output: "not a browser", timedOut: false }) })).rejects.toThrow("WHATSAPP_BROWSER_EXECUTABLE_PATH")
  })

  it.each([
    ["a non-browser executable", { exitCode: 0, output: "hello", timedOut: false }],
    ["a timed out executable", { exitCode: null, output: "Chromium 124", timedOut: true }],
    ["an executable with a nonzero exit", { exitCode: 1, output: "Chromium 124", timedOut: false }],
  ])("rejects %s as a production browser", async (_name, probe) => {
    await expect(validateWhatsAppWorkerConfiguration(productionEnv(), {
      browserVersionProbe: async () => probe,
    })).rejects.toThrow("WHATSAPP_BROWSER_EXECUTABLE_PATH")
  })

  it("rejects production WhatsApp workers outside Node.js 20", async () => {
    await expect(validateWhatsAppWorkerConfiguration(productionEnv(), {
      browserVersionProbe: async () => browserVersion("Chromium 124"),
      nodeVersion: "24.15.0",
    })).rejects.toThrow("Node.js 20")

    await expect(validateWhatsAppWorkerConfiguration(productionEnv(), {
      browserVersionProbe: async () => browserVersion("Chromium 124"),
      nodeVersion: "20.20.2",
    })).resolves.toBeDefined()
  })

  it("accepts only whole-number worker settings and keeps stale detection at least three heartbeats behind", () => {
    expect(parseWhatsAppHeartbeatConfiguration({
      WHATSAPP_HEARTBEAT_INTERVAL_SECONDS: "30",
      WHATSAPP_HEARTBEAT_STALE_AFTER_SECONDS: "90",
    })).toEqual({ heartbeatIntervalMs: 30_000, heartbeatStaleAfterMs: 90_000 })

    for (const value of ["30seconds", "30.5", "3e1", " 30 "]) {
      expect(() => parseWhatsAppHeartbeatConfiguration({
        WHATSAPP_HEARTBEAT_INTERVAL_SECONDS: value,
      })).toThrow("WHATSAPP_HEARTBEAT_INTERVAL_SECONDS")
    }
    expect(() => parseWhatsAppHeartbeatConfiguration({
      WHATSAPP_HEARTBEAT_INTERVAL_SECONDS: "30",
      WHATSAPP_HEARTBEAT_STALE_AFTER_SECONDS: "89",
    })).toThrow("WHATSAPP_HEARTBEAT_STALE_AFTER_SECONDS")
  })

  it("rejects production API middleware startup without an authenticated actor declaration", () => {
    expect(() => assertWhatsAppApiServeConfiguration({
      NODE_ENV: "production",
      DATABASE_URL: "file:/var/lib/aivoya/aivoya.db",
    })).toThrow("WHATSAPP_API_AUTH_MODE")

    expect(() => assertWhatsAppApiServeConfiguration({
      NODE_ENV: "production",
      DATABASE_URL: "file:/var/lib/aivoya/aivoya.db",
      WHATSAPP_API_AUTH_MODE: "authenticated",
    })).not.toThrow()
  })

  it("recovers persisted sessions and expired work, refreshes safe heartbeats, and shuts down cleanly", async () => {
    const account = workerAccount()
    const recoveryAccounts = [
      account,
      workerAccount({ id: "connecting", sessionKey: "session-connecting", status: "connecting" }),
      workerAccount({ id: "reconnecting", sessionKey: "session-reconnecting", status: "reconnecting" }),
      workerAccount({ id: "stopped", sessionKey: "session-stopped", status: "stopped" }),
      workerAccount({ id: "action-required", sessionKey: "session-action-required", status: "action-required" }),
    ]
    const started: WhatsAppSessionAccount[] = []
    const stopped: string[] = []
    const heartbeats: Array<{ accountId: string; workerId: string }> = []
    const recoveryOrder: string[] = []
    const recoveryAt = new Date("2026-07-31T00:00:30.000Z")
    let unfinishedStartJobs = 2
    let heartbeatTick: (() => void) | undefined
    const listeners = new Map<string, () => void>()
    let pollState: "healthy" | "degraded" = "healthy"
    const worker = {
      recoveredJobs: 0,
      recoveredEvents: 0,
      starts: 0,
      stops: 0,
      async processNextJob() {
        recoveryOrder.push(`poll-job:${unfinishedStartJobs}`)
        this.recoveredJobs += 1
        return true
      },
      async processNextEvent() { recoveryOrder.push("poll-event"); this.recoveredEvents += 1; return true },
      start() { this.starts += 1 },
      async stop() { this.stops += 1 },
      health() {
        return {
          state: pollState,
          job: { lastSuccessAt: new Date("2026-07-31T00:00:00.000Z"), lastFailureAt: null },
          event: { lastSuccessAt: new Date("2026-07-31T00:00:00.000Z"), lastFailureAt: null },
        }
      },
    }

    const entry = await startWhatsAppWorker({
      env: developmentEnv(),
      repository: {
        async interruptAuthenticationAttempts(at: Date) {
          recoveryOrder.push(`interrupt:${at.toISOString()}`)
          unfinishedStartJobs = 0
          return 2
        },
        async listRecoveryAccounts() {
          recoveryOrder.push("list")
          return recoveryAccounts
        },
        async recordHeartbeat(accountId: string, workerId: string) {
          heartbeats.push({ accountId, workerId })
          return true
        },
      } as never,
      sessions: {
        async start(recovered: WhatsAppSessionAccount) {
          recoveryOrder.push(`start:${recovered.sessionKey}`)
          started.push(recovered)
        },
        async stop(sessionKey: string) { stopped.push(sessionKey) },
      } as never,
      createWorker: () => worker as never,
      signals: {
        on(signal, listener) { listeners.set(signal, listener) },
        off(signal) { listeners.delete(signal) },
      },
      timers: {
        setInterval(listener) { heartbeatTick = listener; return {} as ReturnType<typeof setInterval> },
        clearInterval() {},
      },
      now: () => new Date(recoveryAt),
    })

    expect(recoveryOrder.slice(0, 5)).toEqual([
      `interrupt:${recoveryAt.toISOString()}`,
      "list",
      "start:session-recovered",
      "poll-job:0",
      "poll-event",
    ])
    expect(started).toEqual([{
      id: "account-recovered",
      sessionKey: "session-recovered",
      credentialStorageKey: "whatsapp/private-session-token",
      authAttemptStartedAt: null,
      authAttemptExpiresAt: null,
    }])
    expect(worker.recoveredJobs).toBe(1)
    expect(worker.recoveredEvents).toBe(1)
    expect(worker.starts).toBe(1)
    expect(heartbeats).toEqual([{ accountId: "account-recovered", workerId: "worker-test" }])

    pollState = "degraded"
    heartbeatTick?.()
    await Promise.resolve()
    expect(heartbeats).toHaveLength(1)

    pollState = "healthy"
    heartbeatTick?.()
    await Promise.resolve()
    expect(heartbeats).toHaveLength(2)

    await listeners.get("SIGTERM")?.()
    await listeners.get("SIGINT")?.()
    expect(worker.stops).toBe(1)
    expect(stopped).toEqual(["session-recovered"])

    await entry.stop()
    expect(worker.stops).toBe(1)
  })

  it("leaves a failed connected recovery action-required without starting it again", async () => {
    const account = workerAccount({ id: "restore-failure", sessionKey: "restore-failure-session" })
    const starts: string[] = []
    let accountStatus = account.status
    const repository = {
      async interruptAuthenticationAttempts() { return 0 },
      async listRecoveryAccounts() { return [account] },
      async updateAccountLifecycle(_accountId: string, input: { status?: typeof accountStatus }) {
        if (input.status) accountStatus = input.status
        return { ...account, status: accountStatus }
      },
      async completeAuthenticationAttempt() { return false },
      async failAuthenticationAttempt() { return false },
      async recordHeartbeat() { return true },
      async enqueueEvent() { return {} },
    }
    const sessions = createWhatsAppSessionManager({
      repository,
      credentialStore: { resolvePath: (key) => `/safe/${key}`, async cleanup() {} },
      engineFactory: ({ sessionKey }) => ({
        on() { return () => undefined },
        async start() {
          starts.push(sessionKey)
          throw new Error("secret restore failure")
        },
        async stop() {},
        async logout() {},
        async sendText() { return { providerMessageId: "unused" } },
        async sendMedia() { return { providerMessageId: "unused" } },
        async getState() { return null },
      }),
    })
    const worker = {
      jobPolls: 0,
      eventPolls: 0,
      starts: 0,
      async processNextJob() { this.jobPolls += 1; return false },
      async processNextEvent() { this.eventPolls += 1; return false },
      start() { this.starts += 1 },
      async stop() {},
      health() {
        return {
          state: "healthy" as const,
          job: { lastSuccessAt: null, lastFailureAt: null },
          event: { lastSuccessAt: null, lastFailureAt: null },
        }
      },
    }

    const entry = await startWhatsAppWorker({
      env: developmentEnv(),
      repository: repository as never,
      sessions,
      createWorker: () => worker as never,
    })

    await entry.stop()
    expect(starts).toEqual([account.sessionKey])
    expect(accountStatus).toBe("action-required")
    expect(worker.jobPolls).toBe(1)
    expect(worker.eventPolls).toBe(1)
    expect(worker.starts).toBe(1)
  })

  it("handles a termination signal while recovery is still starting", async () => {
    let releaseStart: (() => void) | undefined
    const started = new Promise<void>((resolve) => { releaseStart = resolve })
    const listeners = new Map<string, () => void>()
    const worker = {
      starts: 0,
      stops: 0,
      async processNextJob() { return false },
      async processNextEvent() { return false },
      start() { this.starts += 1 },
      async stop() { this.stops += 1 },
      health() {
        return {
          state: "healthy" as const,
          job: { lastSuccessAt: null, lastFailureAt: null },
          event: { lastSuccessAt: null, lastFailureAt: null },
        }
      },
    }
    const startup = startWhatsAppWorker({
      env: developmentEnv(),
      repository: {
        async interruptAuthenticationAttempts() { return 0 },
        async listRecoveryAccounts() { return [workerAccount()] },
        async recordHeartbeat() { return true },
      } as never,
      sessions: {
        async start() { await started },
        async stop() {},
      } as never,
      createWorker: () => worker as never,
      signals: {
        on(signal, listener) { listeners.set(signal, listener) },
        off(signal) { listeners.delete(signal) },
      },
      timers: { setInterval() { return {} as ReturnType<typeof setInterval> }, clearInterval() {} },
    })

    await Promise.resolve()
    expect(listeners.has("SIGTERM")).toBe(true)
    listeners.get("SIGTERM")?.()
    releaseStart?.()
    const entry = await startup

    expect(entry.health().state).toBe("stopped")
    expect(worker.starts).toBe(0)
    expect(worker.stops).toBe(1)
  })

  it("projects healthy, degraded, and stale poll heartbeats without credentials", () => {
    const account = {
      workerHeartbeatAt: new Date("2026-07-31T00:00:00.000Z"),
      credentialStorageKey: "whatsapp/private-session-token",
    }
    const projected = [
      describeWhatsAppWorkerHeartbeat(account, new Date("2026-07-31T00:00:30.000Z"), 120_000),
      describeWhatsAppWorkerHeartbeat(account, new Date("2026-07-31T00:01:00.000Z"), 120_000),
      describeWhatsAppWorkerHeartbeat(account, new Date("2026-07-31T00:02:01.000Z"), 120_000),
    ]

    expect(projected).toEqual([
      { state: "healthy", heartbeatAt: "2026-07-31T00:00:00.000Z" },
      { state: "degraded", heartbeatAt: "2026-07-31T00:00:00.000Z" },
      { state: "stale", heartbeatAt: "2026-07-31T00:00:00.000Z" },
    ])
    expect(JSON.stringify(projected)).not.toContain("private-session-token")
  })
})

function developmentEnv() {
  return {
    NODE_ENV: "development",
    DATABASE_URL: "file:./dev.db",
    WHATSAPP_API_AUTH_MODE: "development",
    WHATSAPP_SESSION_ROOT: ".whatsapp-sessions",
    WHATSAPP_BROWSER_EXECUTABLE_PATH: "/usr/bin/chromium",
    WHATSAPP_WORKER_ID: "worker-test",
  }
}

function productionEnv() {
  return {
    NODE_ENV: "production",
    DATABASE_URL: "file:/var/lib/aivoya/aivoya.db",
    WHATSAPP_API_AUTH_MODE: "authenticated",
    WHATSAPP_SESSION_ROOT: "/var/lib/aivoya/whatsapp",
    WHATSAPP_BROWSER_EXECUTABLE_PATH: "/usr/bin/chromium",
  }
}

function browserVersion(output: string) {
  return { exitCode: 0, output, timedOut: false }
}

function workerAccount(overrides: Partial<WhatsAppAccountRecord> = {}): WhatsAppAccountRecord {
  return { ...workerAccountBase(), ...overrides }
}

function workerAccountBase() {
  const now = new Date("2026-07-31T00:00:00.000Z")
  return {
    id: "account-recovered",
    tenantId: "tenant-a",
    ownerUserId: "sales-a",
    sessionKey: "session-recovered",
    credentialStorageKey: "whatsapp/private-session-token",
    phoneNumber: "+15551234567",
    displayName: "Dedicated test number",
    status: "connected" as const,
    engine: "whatsapp-web.js",
    dailyLimit: 30,
    sentToday: 0,
    sentTodayDate: "",
    lastConnectedAt: now,
    lastDisconnectedAt: null,
    lastActivityAt: now,
    lastError: null,
    workerId: null,
    workerHeartbeatAt: null,
    authAttemptStartedAt: null,
    authAttemptExpiresAt: null,
    reconnectAllowedAt: null,
    consecutiveAuthFailures: 0,
    createdAt: now,
    updatedAt: now,
  }
}
