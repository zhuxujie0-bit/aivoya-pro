import { describe, expect, it, vi } from "vitest"

import {
  handleWhatsAppApiRequest,
  type WhatsAppApiContext,
} from "./whatsapp-api"
import {
  WhatsAppLifecycleCooldownError,
  type AcceptedPendingWhatsAppSend,
} from "./whatsapp-prisma-repository"
import type { RequestActor } from "./request-actor"
import type {
  CreateWhatsAppAccountInput,
  EnqueueWhatsAppJobInput,
  UpdateWhatsAppAccountInput,
  WhatsAppAccountRecord,
  WhatsAppEventRecord,
} from "./whatsapp-types"

const now = new Date("2026-07-31T08:00:00.000Z")
const salesA: RequestActor = { tenantId: "tenant-a", userId: "sales-a", role: "sales" }
const adminA: RequestActor = { tenantId: "tenant-a", userId: "admin-a", role: "admin" }
const adminB: RequestActor = { tenantId: "tenant-b", userId: "admin-b", role: "admin" }

describe("actor-scoped WhatsApp API", () => {
  it("creates an account with opaque server-generated storage identifiers", async () => {
    const repository = new FakeWhatsAppApiRepository()
    const response = await handleWhatsAppApiRequest(request("/api/v1/whatsapp/accounts", {
      method: "POST",
      json: { displayName: "Export Desk" },
    }), context(repository, salesA, {
      randomUUID: sequenceUUID("session-uuid", "credential-uuid"),
    }))

    expect(response.status).toBe(201)
    expect(repository.created).toEqual([{
      actor: salesA,
      input: {
        sessionKey: "session-uuid",
        credentialStorageKey: "whatsapp/credential-uuid",
        displayName: "Export Desk",
      },
    }])
    const body = await response.json()
    expect(body.account).toMatchObject({
      id: "account-1",
      ownerUserId: "sales-a",
      displayName: "Export Desk",
      status: "disconnected",
      reconnectAllowedAt: null,
    })
    expect(JSON.stringify(body)).not.toContain("sessionKey")
    expect(JSON.stringify(body)).not.toContain("credentialStorageKey")
  })

  it("keeps admins strictly read-only, including accounts they would own", async () => {
    const repository = new FakeWhatsAppApiRepository([
      account({ id: "admin-account", ownerUserId: "admin-a" }),
    ])

    const createResponse = await handleWhatsAppApiRequest(request("/api/v1/whatsapp/accounts", {
      method: "POST",
      json: { displayName: "Admin desk" },
    }), context(repository, adminA))
    const lifecycleResponse = await handleWhatsAppApiRequest(request("/api/v1/whatsapp/accounts/admin-account/stop", {
      method: "POST",
      json: {},
    }), context(repository, adminA))
    const sendResponse = await handleWhatsAppApiRequest(request("/api/v1/whatsapp/accounts/other-tenant/messages", {
      method: "POST",
      headers: { "Idempotency-Key": "admin-send" },
      json: { recipient: "+15551234567", text: "hello" },
    }), context(repository, adminA))

    expect(createResponse.status).toBe(403)
    expect(lifecycleResponse.status).toBe(403)
    expect(sendResponse.status).toBe(403)
    expect(repository.created).toHaveLength(0)
    expect(repository.acceptedLifecycle).toHaveLength(0)
    expect(repository.accepted).toHaveLength(0)
  })

  it("projects a stale worker heartbeat without exposing worker credentials", async () => {
    const repository = new FakeWhatsAppApiRepository([account({
      workerHeartbeatAt: new Date("2026-07-31T07:57:59.000Z"),
      credentialStorageKey: "credentials/never-public",
    })])

    const response = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts"),
      context(repository, salesA),
    )
    const body = await response.json() as { accounts: Array<{ worker: unknown }> }

    expect(body.accounts[0]?.worker).toEqual({
      state: "stale",
      heartbeatAt: "2026-07-31T07:57:59.000Z",
    })
    expect(JSON.stringify(body)).not.toContain("never-public")
  })

  it("projects a degraded worker when successful poll heartbeats are aging", async () => {
    const repository = new FakeWhatsAppApiRepository([account({
      workerHeartbeatAt: new Date("2026-07-31T07:59:00.000Z"),
      credentialStorageKey: "credentials/never-public-degraded",
    })])

    const response = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts"),
      context(repository, salesA),
    )
    const body = await response.json() as { accounts: Array<{ worker: unknown }> }

    expect(body.accounts[0]?.worker).toEqual({
      state: "degraded",
      heartbeatAt: "2026-07-31T07:59:00.000Z",
    })
    expect(JSON.stringify(body)).not.toContain("never-public-degraded")
  })

  it("lets sales list and read only their accounts while admin can read tenant accounts", async () => {
    const repository = new FakeWhatsAppApiRepository([
      account({ id: "account-a", ownerUserId: "sales-a" }),
      account({ id: "account-b", ownerUserId: "sales-b" }),
      account({ id: "account-other-tenant", tenantId: "tenant-b", ownerUserId: "sales-c" }),
    ])

    const salesList = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts"),
      context(repository, salesA),
    )
    expect((await salesList.json()).accounts.map((item: { id: string }) => item.id))
      .toEqual(["account-a"])

    const adminList = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts"),
      context(repository, adminA),
    )
    expect((await adminList.json()).accounts.map((item: { id: string }) => item.id))
      .toEqual(["account-a", "account-b"])

    expect((await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-b"),
      context(repository, salesA),
    )).status).toBe(404)
    expect((await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-b"),
      context(repository, adminA),
    )).status).toBe(200)
    expect((await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-a"),
      context(repository, adminB),
    )).status).toBe(404)
  })

  it.each([
    ["connect", "connecting", "start-session"],
    ["reconnect", "reconnecting", "start-session"],
    ["stop", "stopped", "stop-session"],
  ] as const)("enqueues durable %s lifecycle work without an engine", async (action, status, jobType) => {
    const repository = new FakeWhatsAppApiRepository([account()])
    const response = await handleWhatsAppApiRequest(
      request(`/api/v1/whatsapp/accounts/account-1/${action}`, {
        method: "POST",
        headers: { "Idempotency-Key": `${action}-1` },
        json: action === "connect" ? { pairingPhoneNumber: "+1 (555) 123-4567" } : {},
      }),
      context(repository, salesA),
    )

    expect(response.status).toBe(202)
    expect(repository.acceptedLifecycle.at(-1)).toMatchObject({
      actor: salesA,
      accountId: "account-1",
      status,
      type: jobType,
      payload: action === "connect" ? { pairingPhoneNumber: "+15551234567" } : {},
      idempotencyKey: `lifecycle:${action}:${action}-1`,
    })
  })

  it.each(["connect", "reconnect"] as const)(
    "limits an accepted %s authentication attempt to five minutes",
    async (action) => {
      const repository = new FakeWhatsAppApiRepository([account()])

      const response = await handleWhatsAppApiRequest(
        request(`/api/v1/whatsapp/accounts/account-1/${action}`, {
          method: "POST",
          headers: { "Idempotency-Key": `${action}-window` },
          json: {},
        }),
        context(repository, salesA),
      )

      expect(response.status).toBe(202)
      expect(repository.acceptedLifecycle.at(-1)?.authAttemptExpiresAt)
        .toEqual(new Date("2026-07-31T08:05:00.000Z"))
    },
  )

  it("returns a sanitized cooldown conflict without accepting lifecycle work", async () => {
    const repository = new FakeWhatsAppApiRepository([account()])
    repository.lifecycleError = new WhatsAppLifecycleCooldownError(
      new Date("2026-07-31T08:04:00.000Z"),
    )

    const response = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1/reconnect", {
        method: "POST",
        headers: { "Idempotency-Key": "reconnect-cooldown" },
        json: {},
      }),
      context(repository, salesA),
    )

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      ok: false,
      error: {
        code: "authentication_cooldown",
        message: "WhatsApp authentication is temporarily paused.",
        reconnectAllowedAt: "2026-07-31T08:04:00.000Z",
      },
    })
    expect(repository.acceptedLifecycle).toHaveLength(0)
  })

  it("queues credential deletion but does not remove the account before the worker runs", async () => {
    const repository = new FakeWhatsAppApiRepository([account()])
    const response = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1", {
        method: "DELETE",
        headers: { "Idempotency-Key": "delete-1" },
      }),
      context(repository, salesA),
    )

    expect(response.status).toBe(202)
    expect(repository.acceptedLifecycle.at(-1)).toMatchObject({
      status: "deleting",
      type: "delete-session",
      idempotencyKey: "lifecycle:delete:delete-1",
    })
    expect(repository.deleted).toEqual([])
  })

  it("returns 404 for cross-owner mutations, including same-tenant admin mutations", async () => {
    const repository = new FakeWhatsAppApiRepository([account({ ownerUserId: "sales-b" })])

    const salesResponse = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1/stop", { method: "POST", json: {} }),
      context(repository, salesA),
    )
    const adminResponse = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1/stop", { method: "POST", json: {} }),
      context(repository, adminA),
    )
    expect(salesResponse.status).toBe(404)
    expect(adminResponse.status).toBe(403)
    expect(repository.acceptedLifecycle).toHaveLength(0)
  })

  it("projects only safe account status and the latest non-expired connection code", async () => {
    const secret = account({
      status: "connecting",
      phoneNumber: "+15551234567",
      displayName: "US Desk",
      lastError: "Protocol error with /Users/winston/.wwebjs_auth/session-secret and token abc",
      authAttemptStartedAt: new Date("2026-07-31T07:59:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-31T08:05:00.000Z"),
      reconnectAllowedAt: new Date("2026-07-31T08:04:00.000Z"),
    })
    const repository = new FakeWhatsAppApiRepository([secret])
    repository.latestEvent = event({
      type: "qr",
      payload: {
        sessionKey: "must-not-leak",
        qr: "qr-safe-to-display",
        rawEnginePacket: { token: "must-not-leak" },
      },
      createdAt: new Date("2026-07-31T07:59:00.000Z"),
    })

    const response = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1/status"),
      context(repository, adminA),
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.status).toEqual({
      accountId: "account-1",
      status: "connecting",
      phoneNumber: "+15551234567",
      displayName: "US Desk",
      ownerUserId: "sales-a",
      lastConnectedAt: null,
      lastDisconnectedAt: null,
      lastActivityAt: null,
      createdAt: "2026-07-31T07:00:00.000Z",
      updatedAt: "2026-07-31T07:30:00.000Z",
      reconnectAllowedAt: "2026-07-31T08:04:00.000Z",
      error: null,
      worker: { state: "unknown", heartbeatAt: null },
      connectionCode: {
        type: "qr",
        value: "qr-safe-to-display",
        createdAt: "2026-07-31T07:59:00.000Z",
        expiresAt: "2026-07-31T08:01:00.000Z",
      },
    })
    const serialized = JSON.stringify(body)
    for (const secretValue of [
      "sessionKey",
      "credentialStorageKey",
      "rawEnginePacket",
      "token abc",
      ".wwebjs_auth",
    ]) expect(serialized).not.toContain(secretValue)
  })

  it("hides an unexpired connection code created before the current authentication attempt", async () => {
    const repository = new FakeWhatsAppApiRepository([account({
      status: "reconnecting",
      authAttemptStartedAt: new Date("2026-07-31T07:59:30.000Z"),
      authAttemptExpiresAt: new Date("2026-07-31T08:04:30.000Z"),
    })])
    repository.latestEvent = event({
      payload: { qr: "previous-attempt-qr" },
      createdAt: new Date("2026-07-31T07:59:00.000Z"),
    })

    const response = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1/status"),
      context(repository, salesA),
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.status.connectionCode).toBeNull()
    expect(JSON.stringify(body)).not.toContain("previous-attempt-qr")
  })

  it.each([
    ["missing attempt start", null, new Date("2026-07-31T07:59:00.000Z")],
    ["invalid attempt start", new Date("invalid"), new Date("2026-07-31T07:59:00.000Z")],
    ["invalid event creation", new Date("2026-07-31T07:59:00.000Z"), new Date("invalid")],
  ] as const)("fails closed for %s", async (_case, authAttemptStartedAt, eventCreatedAt) => {
    const repository = new FakeWhatsAppApiRepository([account({
      status: "connecting",
      authAttemptStartedAt,
      authAttemptExpiresAt: new Date("2026-07-31T08:05:00.000Z"),
    })])
    repository.latestEvent = event({ createdAt: eventCreatedAt })

    const response = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1/status"),
      context(repository, salesA),
    )

    expect(response.status).toBe(200)
    expect((await response.json()).status.connectionCode).toBeNull()
  })

  it.each([
    ["connected lifecycle", "connected", "2026-07-31T08:05:00.000Z", "2026-07-31T07:59:00.000Z"],
    ["stopped lifecycle", "stopped", "2026-07-31T08:05:00.000Z", "2026-07-31T07:59:00.000Z"],
    ["action-required lifecycle", "action-required", "2026-07-31T08:05:00.000Z", "2026-07-31T07:59:00.000Z"],
    ["expired authentication attempt", "connecting", "2026-07-31T08:00:00.000Z", "2026-07-31T07:59:00.000Z"],
    ["invalid authentication deadline", "connecting", "invalid", "2026-07-31T07:59:00.000Z"],
    ["expired connection event", "reconnecting", "2026-07-31T08:05:00.000Z", "2026-07-31T07:58:00.000Z"],
  ] as const)("hides connection codes for %s", async (_case, status, authAttemptExpiresAt, eventCreatedAt) => {
    const repository = new FakeWhatsAppApiRepository([account({
      status,
      authAttemptExpiresAt: new Date(authAttemptExpiresAt),
    })])
    repository.latestEvent = event({ createdAt: new Date(eventCreatedAt) })

    const response = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1/status"),
      context(repository, salesA),
    )

    expect((await response.json()).status.connectionCode).toBeNull()
  })

  it("does not return an expired QR or malformed pairing payload", async () => {
    const repository = new FakeWhatsAppApiRepository([account()])
    repository.latestEvent = event({
      type: "pairing-code",
      payload: { code: ["bulk", "secret"], raw: "must-not-leak" },
      createdAt: new Date("2026-07-31T07:50:00.000Z"),
    })

    const response = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1/status"),
      context(repository, salesA),
    )
    expect((await response.json()).status.connectionCode).toBeNull()
  })

  it("does not return a connection event belonging to another account", async () => {
    const repository = new FakeWhatsAppApiRepository([account()])
    repository.latestEvent = event({
      accountId: "different-account",
      payload: { qr: "other-account-secret" },
      createdAt: new Date("2026-07-31T07:59:00.000Z"),
    })
    const response = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1/status"),
      {
        ...context(repository, salesA),
        findLatestConnectionEvent: async () => repository.latestEvent,
      },
    )
    const body = await response.json()

    expect(body.status.connectionCode).toBeNull()
    expect(JSON.stringify(body)).not.toContain("other-account-secret")
  })

  it("accepts exactly one normalized recipient and returns the persisted receipt state", async () => {
    const repository = new FakeWhatsAppApiRepository([account({ status: "connected" })])
    const response = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1/messages", {
        method: "POST",
        headers: { "Idempotency-Key": "manual-1" },
        json: {
          recipient: "+1 (555) 123-4567",
          text: "  Can I send the catalog?  ",
        },
      }),
      context(repository, salesA),
    )

    expect(response.status).toBe(200)
    expect(repository.accepted).toEqual([{
      accountId: "account-1",
      externalChatId: "+15551234567",
      recipientHandle: "+15551234567",
      text: "Can I send the catalog?",
      idempotencyKey: "manual:manual-1",
      createdAt: now,
      availableAt: now,
      maxAttempts: 5,
    }])
    expect(await response.json()).toEqual({
      ok: true,
      job: { id: "job-1", status: "completed" },
      conversation: { id: "conversation-1" },
      message: { id: "message-1", status: "delivered" },
    })
  })

  it.each([
    [{ recipient: "+15551234567", text: "hello" }, {}, 400],
    [{ recipient: ["+15551234567"], text: "hello" }, { "Idempotency-Key": "manual" }, 400],
    [{ recipients: ["+15551234567"], text: "hello" }, { "Idempotency-Key": "manual" }, 400],
    [{ recipient: "+15551234567", messages: ["hello"] }, { "Idempotency-Key": "manual" }, 400],
    [{ recipient: "+15551234567", text: ["hello"] }, { "Idempotency-Key": "manual" }, 400],
    [{ recipient: "555-1234", text: "hello" }, { "Idempotency-Key": "manual" }, 400],
    [{ recipient: "+15551234567", text: "   " }, { "Idempotency-Key": "manual" }, 400],
    [[{ recipient: "+15551234567", text: "hello" }], { "Idempotency-Key": "manual" }, 400],
  ])("rejects non-idempotent, bulk-shaped, or invalid manual outreach %#", async (json, headers, expectedStatus) => {
    const repository = new FakeWhatsAppApiRepository([account({ status: "connected" })])
    const response = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1/messages", {
        method: "POST",
        headers,
        json,
      }),
      context(repository, salesA),
    )

    expect(response.status).toBe(expectedStatus)
    expect(repository.accepted).toHaveLength(0)
  })

  it("returns 404 for cross-owner and cross-tenant sends but 403 for an intentional admin send", async () => {
    const repository = new FakeWhatsAppApiRepository([
      account({ id: "employee-account", ownerUserId: "sales-b" }),
      account({ id: "other-tenant", tenantId: "tenant-b", ownerUserId: "sales-c" }),
    ])
    const send = (accountId: string, actor: RequestActor) => handleWhatsAppApiRequest(
      request(`/api/v1/whatsapp/accounts/${accountId}/messages`, {
        method: "POST",
        headers: { "Idempotency-Key": "manual-1" },
        json: { recipient: "+15551234567", text: "hello" },
      }),
      context(repository, actor),
    )

    expect((await send("employee-account", salesA)).status).toBe(404)
    expect((await send("other-tenant", salesA)).status).toBe(404)
    expect((await send("other-tenant", adminA)).status).toBe(403)
    expect((await send("employee-account", adminA)).status).toBe(403)
    expect(repository.accepted).toHaveLength(0)
  })

  it.each([
    ["create unknown key", "/api/v1/whatsapp/accounts", { displayName: "Desk", dailyLimit: 20 }],
    ["connect unknown key", "/api/v1/whatsapp/accounts/account-1/connect", { pairingPhoneNumber: "+15551234567", raw: true }],
    ["reconnect nonempty body", "/api/v1/whatsapp/accounts/account-1/reconnect", { force: true }],
    ["stop nonempty body", "/api/v1/whatsapp/accounts/account-1/stop", { reason: "raw" }],
    ["manual unknown key", "/api/v1/whatsapp/accounts/account-1/messages", { recipient: "+15551234567", text: "hello", recipients: [] }],
  ])("rejects exact-key violation: %s", async (_name, path, json) => {
    const repository = new FakeWhatsAppApiRepository([account({ status: "connected" })])
    const response = await handleWhatsAppApiRequest(request(path, {
      method: "POST",
      headers: { "Idempotency-Key": "bounded-1" },
      json,
    }), context(repository, salesA))

    expect(response.status).toBe(400)
  })

  it("requires JSON and rejects declared or actual bodies over 16 KiB", async () => {
    const repository = new FakeWhatsAppApiRepository([account()])
    const notJson = new Request("https://aivoya.test/api/v1/whatsapp/accounts", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ displayName: "Desk" }),
    })
    const declaredLarge = new Request("https://aivoya.test/api/v1/whatsapp/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": "20000" },
      body: "{}",
    })
    const actualLarge = request("/api/v1/whatsapp/accounts", {
      method: "POST",
      json: { displayName: "x".repeat(17_000) },
    })

    for (const candidate of [notJson, declaredLarge, actualLarge]) {
      expect((await handleWhatsAppApiRequest(candidate, context(repository, salesA))).status).toBe(400)
    }
    expect(repository.created).toHaveLength(0)
  })

  it("bounds display name, pairing number, text, and idempotency values", async () => {
    const repository = new FakeWhatsAppApiRepository([account({ status: "connected" })])
    const candidates = [
      request("/api/v1/whatsapp/accounts", { method: "POST", json: { displayName: "x".repeat(101) } }),
      request("/api/v1/whatsapp/accounts/account-1/connect", { method: "POST", json: { pairingPhoneNumber: `+${"1".repeat(33)}` } }),
      request("/api/v1/whatsapp/accounts/account-1/messages", {
        method: "POST",
        headers: { "Idempotency-Key": "x".repeat(129) },
        json: { recipient: "+15551234567", text: "hello" },
      }),
      request("/api/v1/whatsapp/accounts/account-1/messages", {
        method: "POST",
        headers: { "Idempotency-Key": "manual" },
        json: { recipient: "+15551234567", text: "x".repeat(4097) },
      }),
    ]
    for (const candidate of candidates) {
      expect((await handleWhatsAppApiRequest(candidate, context(repository, salesA))).status).toBe(400)
    }
  })

  it("adds an Allow header to method-not-allowed responses", async () => {
    const repository = new FakeWhatsAppApiRepository([account()])
    const list = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts", { method: "PATCH" }),
      context(repository, salesA),
    )
    const status = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1/status", { method: "POST", json: {} }),
      context(repository, salesA),
    )

    expect(list.status).toBe(405)
    expect(list.headers.get("Allow")).toBe("GET, POST")
    expect(status.status).toBe(405)
    expect(status.headers.get("Allow")).toBe("GET")
  })

  it("sanitizes repository failures instead of returning raw credentials or provider data", async () => {
    const repository = new FakeWhatsAppApiRepository([account({ status: "connected" })])
    repository.acceptError = new Error("secret token=abc at /Users/winston/.wwebjs_auth")
    const response = await handleWhatsAppApiRequest(
      request("/api/v1/whatsapp/accounts/account-1/messages", {
        method: "POST",
        headers: { "Idempotency-Key": "manual-1" },
        json: { recipient: "+15551234567", text: "hello" },
      }),
      context(repository, salesA),
    )
    const serialized = JSON.stringify(await response.json())

    expect(response.status).toBe(500)
    expect(serialized).toContain("WhatsApp 服务暂时不可用")
    expect(serialized).not.toContain("secret")
    expect(serialized).not.toContain(".wwebjs_auth")
  })
})

function context(
  repository: FakeWhatsAppApiRepository,
  actor: RequestActor,
  overrides: Partial<WhatsAppApiContext> = {},
): WhatsAppApiContext {
  return {
    actor,
    repository,
    now: () => now,
    randomUUID: () => "generated-uuid",
    connectionCodeTtlMs: 120_000,
    findLatestConnectionEvent: async (accountId) => repository.findLatestConnectionEvent(accountId),
    ...overrides,
  }
}

function request(path: string, input: {
  method?: string
  headers?: HeadersInit
  json?: unknown
} = {}) {
  return new Request(`https://aivoya.test${path}`, {
    method: input.method,
    headers: {
      ...(input.json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...input.headers,
    },
    body: input.json === undefined ? undefined : JSON.stringify(input.json),
  })
}

function sequenceUUID(...values: string[]) {
  const next = vi.fn()
  for (const value of values) next.mockReturnValueOnce(value)
  return next
}

function account(overrides: Partial<WhatsAppAccountRecord> = {}): WhatsAppAccountRecord {
  return {
    id: "account-1",
    tenantId: "tenant-a",
    ownerUserId: "sales-a",
    sessionKey: "opaque-session",
    phoneNumber: null,
    displayName: "",
    status: "disconnected",
    engine: "whatsapp-web.js",
    credentialStorageKey: "credentials/private",
    dailyLimit: 30,
    sentToday: 0,
    sentTodayDate: "2026-07-31",
    lastConnectedAt: null,
    lastDisconnectedAt: null,
    lastActivityAt: null,
    lastError: null,
    workerId: null,
    workerHeartbeatAt: null,
    authAttemptStartedAt: null,
    authAttemptExpiresAt: null,
    reconnectAllowedAt: null,
    consecutiveAuthFailures: 0,
    createdAt: new Date("2026-07-31T07:00:00.000Z"),
    updatedAt: new Date("2026-07-31T07:30:00.000Z"),
    ...overrides,
  }
}

function event(overrides: Partial<WhatsAppEventRecord> = {}): WhatsAppEventRecord {
  return {
    id: "event-1",
    accountId: "account-1",
    providerEventId: "provider-event-1",
    type: "qr",
    payload: { qr: "qr-code" },
    status: "pending",
    attempts: 0,
    maxAttempts: 5,
    availableAt: now,
    lockedAt: null,
    leaseExpiresAt: null,
    lockedBy: null,
    processedAt: null,
    lastError: null,
    createdAt: now,
    ...overrides,
  }
}

class FakeWhatsAppApiRepository {
  readonly accounts: WhatsAppAccountRecord[]
  readonly created: Array<{ actor: RequestActor; input: CreateWhatsAppAccountInput }> = []
  readonly updated: Array<{ actor: RequestActor; accountId: string; input: UpdateWhatsAppAccountInput }> = []
  readonly enqueued: EnqueueWhatsAppJobInput[] = []
  readonly acceptedLifecycle: Array<{
    actor: RequestActor
    accountId: string
    status: string
    type: string
    payload: Record<string, unknown>
    idempotencyKey: string
    authAttemptExpiresAt?: Date
  }> = []
  readonly deleted: Array<{ actor: RequestActor; accountId: string }> = []
  readonly accepted: unknown[] = []
  latestEvent: WhatsAppEventRecord | null = null
  acceptError: Error | null = null
  lifecycleError: Error | null = null

  constructor(accounts: WhatsAppAccountRecord[] = []) {
    this.accounts = [...accounts]
  }

  async createAccount(actor: RequestActor, input: CreateWhatsAppAccountInput) {
    this.created.push({ actor, input })
    const created = account({
      id: `account-${this.accounts.length + 1}`,
      tenantId: actor.tenantId,
      ownerUserId: actor.userId,
      sessionKey: input.sessionKey,
      credentialStorageKey: input.credentialStorageKey,
      displayName: input.displayName ?? "",
      dailyLimit: input.dailyLimit ?? 30,
    })
    this.accounts.push(created)
    return created
  }

  async listAccounts(actor: RequestActor) {
    return this.accounts.filter((item) =>
      item.tenantId === actor.tenantId
      && (actor.role === "admin" || item.ownerUserId === actor.userId))
  }

  async findAccount(actor: RequestActor, accountId: string) {
    return (await this.listAccounts(actor)).find((item) => item.id === accountId) ?? null
  }

  async findOwnedAccount(actor: RequestActor, accountId: string) {
    return this.accounts.find((item) =>
      item.id === accountId
      && item.tenantId === actor.tenantId
      && item.ownerUserId === actor.userId) ?? null
  }

  async updateOwnedAccount(actor: RequestActor, accountId: string, input: UpdateWhatsAppAccountInput) {
    const found = await this.findOwnedAccount(actor, accountId)
    if (!found) return null
    Object.assign(found, input, { updatedAt: now })
    this.updated.push({ actor, accountId, input })
    return found
  }

  async enqueueJob(input: EnqueueWhatsAppJobInput) {
    this.enqueued.push(input)
    return { id: `job-${this.enqueued.length}` }
  }

  async acceptLifecycle(input: {
    actor: RequestActor
    accountId: string
    status: WhatsAppAccountRecord["status"]
    type: EnqueueWhatsAppJobInput["type"]
    payload: Record<string, unknown>
    idempotencyKey: string
    authAttemptExpiresAt?: Date
  }) {
    if (this.lifecycleError) throw this.lifecycleError
    const found = await this.findOwnedAccount(input.actor, input.accountId)
    if (!found) return null
    Object.assign(found, { status: input.status, updatedAt: now })
    this.acceptedLifecycle.push(input)
    return { account: found, job: { id: `job-${this.acceptedLifecycle.length}`, status: "pending" } }
  }

  async deleteOwnedAccount(actor: RequestActor, accountId: string) {
    this.deleted.push({ actor, accountId })
    return true
  }

  async acceptPendingSend(input: unknown): Promise<AcceptedPendingWhatsAppSend> {
    if (this.acceptError) throw this.acceptError
    this.accepted.push(input)
    return {
      jobId: "job-1",
      jobStatus: "completed",
      conversationId: "conversation-1",
      messageId: "message-1",
      messageStatus: "delivered",
    }
  }

  async findLatestConnectionEvent(accountId: string) {
    return this.latestEvent?.accountId === accountId ? this.latestEvent : null
  }
}
