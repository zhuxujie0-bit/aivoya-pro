import { describe, expect, it, vi } from "vitest"

import {
  connectWhatsAppAccount,
  createWhatsAppAccount,
  deleteWhatsAppAccount,
  getWhatsAppAccountStatus,
  listWhatsAppAccounts,
  reconnectWhatsAppAccount,
  sendWhatsAppMessage,
  stopWhatsAppAccount,
} from "./client"

describe("typed WhatsApp browser client", () => {
  it("uses the exact Aivoya account lifecycle, status, and message routes", async () => {
    const calls: Array<{ url: string; method: string; idempotencyKey: string | null; body: unknown }> = []
    const requestFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({
        url,
        method: init?.method ?? "GET",
        idempotencyKey: new Headers(init?.headers).get("Idempotency-Key"),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      })
      if (url.endsWith("/messages")) {
        return response({
          ok: true,
          job: { id: "job-1", status: "pending", raw: "secret" },
          conversation: { id: "conversation-1", raw: "secret" },
          message: { id: "message-1", status: "pending", raw: "secret" },
          raw: "secret",
        })
      }
      if (url.endsWith("/status")) return response({ ok: true, status: validStatus({ raw: "secret" }), raw: "secret" })
      if (url.endsWith("/accounts") && init?.method === "GET") {
        return response({ ok: true, accounts: [{ ...validAccount(), raw: "secret" }], raw: "secret" })
      }
      if (url.endsWith("/accounts") && init?.method === "POST") {
        return response({ ok: true, account: { ...validAccount(), raw: "secret" }, raw: "secret" })
      }
      return response({
        ok: true,
        account: { ...validAccount(), raw: "secret" },
        operation: { status: "pending", raw: "secret" },
        raw: "secret",
      })
    })
    const config = { apiBaseUrl: "https://api.aivoya.test/", fetch: requestFetch }

    await listWhatsAppAccounts(config)
    await createWhatsAppAccount({ displayName: "Export Desk" }, config)
    await getWhatsAppAccountStatus("account / 1", config)
    await connectWhatsAppAccount("account / 1", { pairingPhoneNumber: "+15551234567" }, { ...config, idempotencyKey: "connect-1" })
    await reconnectWhatsAppAccount("account / 1", { ...config, idempotencyKey: "reconnect-1" })
    await stopWhatsAppAccount("account / 1", { ...config, idempotencyKey: "stop-1" })
    await deleteWhatsAppAccount("account / 1", { ...config, idempotencyKey: "delete-1" })
    await sendWhatsAppMessage("account / 1", {
      recipient: "+15551234567",
      text: "Hello",
      idempotencyKey: "manual-1",
    }, config)

    expect(calls).toEqual([
      { url: "https://api.aivoya.test/api/v1/whatsapp/accounts", method: "GET", idempotencyKey: null, body: null },
      { url: "https://api.aivoya.test/api/v1/whatsapp/accounts", method: "POST", idempotencyKey: null, body: { displayName: "Export Desk" } },
      { url: "https://api.aivoya.test/api/v1/whatsapp/accounts/account%20%2F%201/status", method: "GET", idempotencyKey: null, body: null },
      { url: "https://api.aivoya.test/api/v1/whatsapp/accounts/account%20%2F%201/connect", method: "POST", idempotencyKey: "connect-1", body: { pairingPhoneNumber: "+15551234567" } },
      { url: "https://api.aivoya.test/api/v1/whatsapp/accounts/account%20%2F%201/reconnect", method: "POST", idempotencyKey: "reconnect-1", body: {} },
      { url: "https://api.aivoya.test/api/v1/whatsapp/accounts/account%20%2F%201/stop", method: "POST", idempotencyKey: "stop-1", body: {} },
      { url: "https://api.aivoya.test/api/v1/whatsapp/accounts/account%20%2F%201", method: "DELETE", idempotencyKey: "delete-1", body: null },
      { url: "https://api.aivoya.test/api/v1/whatsapp/accounts/account%20%2F%201/messages", method: "POST", idempotencyKey: "manual-1", body: { recipient: "+15551234567", text: "Hello" } },
    ])
  })

  it.each([
    ["list", () => listWhatsAppAccounts({ fetch: malformedFetch({ ok: true, accounts: [{}] }) })],
    ["create", () => createWhatsAppAccount({}, { fetch: malformedFetch({ ok: true, account: { ...validAccount(), id: 1 } }) })],
    ["status", () => getWhatsAppAccountStatus("account-1", { fetch: malformedFetch({ ok: true, status: { ...validStatus(), connectionCode: { raw: "secret" } } }) })],
    ["connect", () => connectWhatsAppAccount("account-1", {}, { fetch: malformedFetch({ ok: true, account: validAccount(), operation: {} }) })],
    ["reconnect", () => reconnectWhatsAppAccount("account-1", { fetch: malformedFetch({ ok: true, account: validAccount(), operation: { status: "done" } }) })],
    ["stop", () => stopWhatsAppAccount("account-1", { fetch: malformedFetch({ ok: true, account: validAccount({ displayName: { raw: "secret" } }), operation: { status: "pending" } }) })],
    ["delete", () => deleteWhatsAppAccount("account-1", { fetch: malformedFetch({ ok: true, account: validAccount() }) })],
    ["message", () => sendWhatsAppMessage("account-1", {
      recipient: "+15551234567",
      text: "hello",
      idempotencyKey: "manual",
    }, { fetch: malformedFetch({ ok: true, job: { id: "job-1", status: "mystery" }, conversation: { id: "c" }, message: { id: "m", status: "pending" } }) })],
  ])("rejects malformed %s success payloads", async (_name, invoke) => {
    expect(await invoke()).toEqual({
      ok: false,
      error: {
        code: "unavailable",
        message: "WhatsApp 服务返回了无法识别的响应。",
      },
    })
  })

  it("allowlists successful response fields instead of exposing nested raw data", async () => {
    const result = await listWhatsAppAccounts({
      fetch: async () => response({
        ok: true,
        accounts: [{ ...validAccount(), rawEngine: { token: "secret" } }],
        raw: { token: "secret" },
      }),
    })

    expect(result).toEqual({ ok: true, accounts: [validAccount()] })
    expect(JSON.stringify(result)).not.toContain("secret")
  })

  it("returns localized sanitized errors for server and transport failures", async () => {
    const forbidden = await sendWhatsAppMessage("account-1", {
      recipient: "+15551234567",
      text: "Hello",
      idempotencyKey: "manual-1",
    }, {
      fetch: async () => response({
        ok: false,
        error: {
          code: "forbidden",
          message: "raw secret token abc",
        },
      }, 403),
    })
    const interrupted = await listWhatsAppAccounts({
      fetch: async () => { throw new TypeError("Failed to fetch token=abc") },
    })
    const malformed = await listWhatsAppAccounts({
      fetch: async () => new Response("<html>provider stack trace secret</html>", { status: 502 }),
    })

    expect(forbidden).toEqual({
      ok: false,
      error: {
        code: "forbidden",
        message: "您无权执行此 WhatsApp 操作。",
      },
    })
    expect(interrupted).toEqual({
      ok: false,
      error: {
        code: "unavailable",
        message: "无法连接 WhatsApp 服务，请稍后重试。",
      },
    })
    expect(malformed).toEqual({
      ok: false,
      error: {
        code: "unavailable",
        message: "WhatsApp 服务返回了无法识别的响应。",
      },
    })
  })

  it("allowlists a valid authentication cooldown timestamp and localizes the error", async () => {
    const result = await reconnectWhatsAppAccount("account-1", {
      fetch: async () => response({
        ok: false,
        error: {
          code: "authentication_cooldown",
          message: "provider token secret",
          reconnectAllowedAt: "2026-07-31T08:04:00.000Z",
          raw: { token: "secret" },
        },
        raw: "secret",
      }, 409),
    })

    expect(result).toEqual({
      ok: false,
      error: {
        code: "authentication_cooldown",
        message: "WhatsApp 身份验证暂时暂停，请稍后重试。",
        reconnectAllowedAt: "2026-07-31T08:04:00.000Z",
      },
    })
    expect(JSON.stringify(result)).not.toContain("secret")
  })

  it.each([
    ["missing", undefined],
    ["non-string", 1],
    ["invalid", "not-a-date"],
    ["non-canonical", "2026-07-31T08:04:00Z"],
  ])("rejects a %s authentication cooldown timestamp", async (_case, reconnectAllowedAt) => {
    const result = await reconnectWhatsAppAccount("account-1", {
      fetch: async () => response({
        ok: false,
        error: { code: "authentication_cooldown", reconnectAllowedAt },
      }, 409),
    })

    expect(result).toEqual({
      ok: false,
      error: {
        code: "unavailable",
        message: "WhatsApp 服务暂时不可用，请稍后重试。",
      },
    })
  })

  it.each([
    ["account", () => listWhatsAppAccounts({ fetch: malformedFetch({ ok: true, accounts: [validAccount({ reconnectAllowedAt: "later" })] }) })],
    ["status", () => getWhatsAppAccountStatus("account-1", { fetch: malformedFetch({ ok: true, status: validStatus({ reconnectAllowedAt: "later" }) }) })],
  ])("rejects malformed %s reconnect timestamps", async (_case, invoke) => {
    expect(await invoke()).toEqual({
      ok: false,
      error: {
        code: "unavailable",
        message: "WhatsApp 服务返回了无法识别的响应。",
      },
    })
  })

  it("requires manual-send idempotency before making a browser request", async () => {
    const requestFetch = vi.fn()
    const result = await sendWhatsAppMessage("account-1", {
      recipient: "+15551234567",
      text: "Hello",
      idempotencyKey: "   ",
    }, { fetch: requestFetch })

    expect(result).toEqual({
      ok: false,
      error: {
        code: "invalid_request",
        message: "发送 WhatsApp 消息需要幂等键。",
      },
    })
    expect(requestFetch).not.toHaveBeenCalled()
  })
})

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function malformedFetch(body: unknown) {
  return async () => response(body)
}

function validAccount(overrides: Record<string, unknown> = {}) {
  return {
    id: "account-1",
    ownerUserId: "sales-a",
    phoneNumber: null,
    displayName: "Desk",
    status: "connected",
    dailyLimit: 30,
    sentToday: 0,
    lastConnectedAt: null,
    lastDisconnectedAt: null,
    lastActivityAt: null,
    createdAt: "2026-07-31T08:00:00.000Z",
    updatedAt: "2026-07-31T08:00:00.000Z",
    reconnectAllowedAt: null,
    error: null,
    ...overrides,
  }
}

function validStatus(overrides: Record<string, unknown> = {}) {
  return {
    accountId: "account-1",
    status: "connected",
    phoneNumber: null,
    displayName: "Desk",
    ownerUserId: "sales-a",
    lastConnectedAt: null,
    lastDisconnectedAt: null,
    lastActivityAt: null,
    createdAt: "2026-07-31T08:00:00.000Z",
    updatedAt: "2026-07-31T08:00:00.000Z",
    reconnectAllowedAt: null,
    error: null,
    connectionCode: null,
    ...overrides,
  }
}
