import { afterEach, describe, expect, it, vi } from "vitest"

import { prisma } from "./db"
import {
  createWhatsAppRuntime,
  isWhatsAppApiPath,
} from "./whatsapp-runtime"
import type { RequestActor } from "./request-actor"

describe("WhatsApp API runtime", () => {
  afterEach(() => vi.restoreAllMocks())

  it("matches only Aivoya WhatsApp routes", () => {
    expect(isWhatsAppApiPath("/api/v1/whatsapp/accounts")).toBe(true)
    expect(isWhatsAppApiPath("/api/v1/whatsapp/accounts/account-1/status")).toBe(true)
    expect(isWhatsAppApiPath("/api/v1/whatsapp-web.js/accounts")).toBe(false)
    expect(isWhatsAppApiPath("/engine/whatsapp/accounts")).toBe(false)
    expect(isWhatsAppApiPath("/api/v1/channel-accounts")).toBe(false)
  })

  it("resolves one actor and sends the request through the actor-scoped API", async () => {
    const actor: RequestActor = { tenantId: "tenant-a", userId: "sales-a", role: "sales" }
    const resolve = vi.fn(async () => actor)
    const repository = {
      async listAccounts(receivedActor: RequestActor) {
        expect(receivedActor).toEqual(actor)
        return []
      },
    }
    const runtime = createWhatsAppRuntime({
      actorResolver: { resolve },
      repository: repository as never,
      findLatestConnectionEvent: async () => null,
    })

    const response = await runtime.handle(new Request("https://aivoya.test/api/v1/whatsapp/accounts"))

    expect(response.status).toBe(200)
    expect(resolve).toHaveBeenCalledOnce()
  })

  it("does not claim or process durable jobs while handling a request", async () => {
    const repository = {
      async listAccounts() { return [] },
      claimJob: vi.fn(),
      claimEvent: vi.fn(),
    }
    const runtime = createWhatsAppRuntime({
      actorResolver: {
        async resolve() {
          return { tenantId: "tenant-a", userId: "sales-a", role: "sales" }
        },
      },
      repository: repository as never,
      findLatestConnectionEvent: async () => null,
    })

    await runtime.handle(new Request("https://aivoya.test/api/v1/whatsapp/accounts"))

    expect(repository.claimJob).not.toHaveBeenCalled()
    expect(repository.claimEvent).not.toHaveBeenCalled()
  })

  it("uses the configured worker heartbeat stale threshold in API responses", async () => {
    const now = new Date("2026-07-31T08:00:00.000Z")
    const runtime = createWhatsAppRuntime({
      actorResolver: { async resolve() { return { tenantId: "tenant-a", userId: "sales-a", role: "sales" } } },
      repository: {
        async listAccounts() {
          return [{
            id: "account-1", tenantId: "tenant-a", ownerUserId: "sales-a", sessionKey: "secret-session",
            credentialStorageKey: "secret-storage", phoneNumber: null, displayName: "Desk", status: "connected",
            engine: "whatsapp-web.js", dailyLimit: 30, sentToday: 0, sentTodayDate: "", lastConnectedAt: null,
            lastDisconnectedAt: null, lastActivityAt: null, lastError: null, workerId: "worker-1",
            workerHeartbeatAt: new Date("2026-07-31T07:59:00.000Z"), createdAt: now, updatedAt: now,
          }]
        },
      } as never,
      now: () => now,
      workerHeartbeatStaleAfterMs: 30_000,
      findLatestConnectionEvent: async () => null,
    })

    const response = await runtime.handle(new Request("https://aivoya.test/api/v1/whatsapp/accounts"))
    const body = await response.json() as { accounts: Array<{ worker: unknown }> }

    expect(body.accounts[0]?.worker).toEqual({ state: "stale", heartbeatAt: "2026-07-31T07:59:00.000Z" })
  })

  it("returns stored connection codes when the runtime uses an injected Prisma repository", async () => {
    const now = new Date("2026-08-03T09:00:00.000Z")
    vi.spyOn(prisma.whatsAppEvent, "findFirst").mockResolvedValue({
      id: "event-1",
      accountId: "account-1",
      providerEventId: "provider-event-1",
      type: "qr",
      payload: { qr: "qr-value" },
      status: "completed",
      attempts: 1,
      maxAttempts: 5,
      availableAt: now,
      lockedAt: null,
      leaseExpiresAt: null,
      lockedBy: null,
      lastError: null,
      processedAt: now,
      createdAt: now,
    })
    const runtime = createWhatsAppRuntime({
      actorResolver: { async resolve() { return { tenantId: "tenant-a", userId: "sales-a", role: "sales" } } },
      repository: {
        async findAccount() {
          return {
            id: "account-1", tenantId: "tenant-a", ownerUserId: "sales-a", sessionKey: "session-1",
            credentialStorageKey: "storage-1", phoneNumber: null, displayName: "Desk", status: "connecting",
            engine: "whatsapp-web.js", dailyLimit: 30, sentToday: 0, sentTodayDate: "", lastConnectedAt: null,
            lastDisconnectedAt: null, lastActivityAt: null, lastError: null, workerId: "worker-1",
            workerHeartbeatAt: now, authAttemptStartedAt: now,
            authAttemptExpiresAt: new Date("2026-08-03T09:05:00.000Z"), reconnectAllowedAt: null,
            consecutiveAuthFailures: 0, createdAt: now, updatedAt: now,
          }
        },
      } as never,
      now: () => now,
    })

    const response = await runtime.handle(new Request("https://aivoya.test/api/v1/whatsapp/accounts/account-1/status"))
    const body = await response.json() as { status: { connectionCode: unknown } }

    expect(body.status.connectionCode).toEqual({
      type: "qr",
      value: "qr-value",
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 120_000).toISOString(),
    })
  })

  it("sanitizes actor-resolution failures at the runtime boundary", async () => {
    const runtime = createWhatsAppRuntime({
      actorResolver: {
        async resolve() {
          throw new Error("session token secret at /Users/winston/private")
        },
      },
      repository: {} as never,
      findLatestConnectionEvent: async () => null,
    })

    const response = await runtime.handle(new Request("https://aivoya.test/api/v1/whatsapp/accounts"))
    const serialized = JSON.stringify(await response.json())

    expect(response.status).toBe(500)
    expect(serialized).toContain("WhatsApp 服务暂时不可用")
    expect(serialized).not.toContain("session token")
    expect(serialized).not.toContain("/Users/winston")
  })
})
