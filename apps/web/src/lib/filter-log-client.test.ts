import { describe, expect, it, vi } from "vitest"

import { listFilteredEmail, restoreFilteredEmail } from "./filter-log-client"

describe("filtered email client", () => {
  it("encodes metadata filters and pagination", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      items: [{
        ingestId: "ingest-1",
        senderAddress: "news@example.com",
        senderName: "News",
        subject: "Monthly update",
        receivedAt: "2026-07-29T01:00:00.000Z",
        category: "marketing_newsletter",
        classificationConfidence: 0.98,
        reasonCodes: ["newsletter_headers_detected"],
        retentionExpiresAt: "2026-08-29T01:00:00.000Z",
        restoreState: "available",
      }],
      page: 2,
      pageSize: 10,
      total: 11,
      totalPages: 2,
    }), { status: 200 }))

    const result = await listFilteredEmail({
      category: "marketing_newsletter",
      query: "报价 & news",
      page: 2,
      pageSize: 10,
    }, {
      apiBaseUrl: "http://aivoya.test/",
      fetch: fetchSpy,
    })

    expect(result).toEqual({
      ok: true,
      items: [{
        ingestId: "ingest-1",
        senderAddress: "news@example.com",
        senderName: "News",
        subject: "Monthly update",
        receivedAt: "2026-07-29T01:00:00.000Z",
        category: "marketing_newsletter",
        classificationConfidence: 0.98,
        reasonCodes: ["newsletter_headers_detected"],
        retentionExpiresAt: "2026-08-29T01:00:00.000Z",
        restoreState: "available",
      }],
      page: 2,
      pageSize: 10,
      total: 11,
      totalPages: 2,
    })
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://aivoya.test/api/v1/email-classifications/filtered?category=marketing_newsletter&q=%E6%8A%A5%E4%BB%B7+%26+news&page=2&pageSize=10",
      { method: "GET" },
    )
  })

  it("does not expose private content or mailbox locators returned by an upstream service", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      items: [{
        ingestId: "ingest-private",
        senderAddress: "sender@example.com",
        senderName: "Sender",
        subject: "Private payload probe",
        receivedAt: null,
        category: "bounce",
        classificationConfidence: 1,
        reasonCodes: ["bounce_detected"],
        retentionExpiresAt: "2026-08-29T01:00:00.000Z",
        restoreState: "restore_pending",
        body: "private body",
        rawHeaders: { authorization: "mailbox credential" },
        attachments: [{ contents: "secret bytes", path: "/private/file" }],
        authSecret: "credential-secret",
        channelAccountId: "account-secret",
        mailboxName: "INBOX",
        uidValidity: "private-validity",
        uid: "private-uid",
        providerLocator: "private-locator",
      }],
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
      cursor: "private-cursor",
    }), { status: 200 }))

    await expect(listFilteredEmail({}, {
      apiBaseUrl: "http://aivoya.test",
      fetch: fetchSpy,
    })).resolves.toEqual({
      ok: true,
      items: [{
        ingestId: "ingest-private",
        senderAddress: "sender@example.com",
        senderName: "Sender",
        subject: "Private payload probe",
        receivedAt: null,
        category: "bounce",
        classificationConfidence: 1,
        reasonCodes: ["bounce_detected"],
        retentionExpiresAt: "2026-08-29T01:00:00.000Z",
        restoreState: "restore_pending",
      }],
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
    })
  })

  it("fails closed on malformed success payloads and returns fresh dense reason arrays", async () => {
    const originalReasons = ["bounce_detected"]
    const valid = validClientPage({ reasonCodes: originalReasons })
    const malformed = [
      null,
      [],
      { ...valid, items: null },
      { ...valid, page: 0 },
      { ...valid, pageSize: 101 },
      { ...valid, total: Number.MAX_SAFE_INTEGER + 1 },
      { ...valid, totalPages: 2 },
      { ...valid, items: [{ ...valid.items[0], category: "customer_buyer" }] },
      { ...valid, items: [{ ...valid.items[0], restoreState: "expired" }] },
      { ...valid, items: [{ ...valid.items[0], retentionExpiresAt: "not-a-date" }] },
      { ...valid, items: [{ ...valid.items[0], senderAddress: "a".repeat(321) }] },
      { ...valid, items: [{ ...valid.items[0], classificationConfidence: 2 }] },
      { ...valid, items: [{ ...valid.items[0], reasonCodes: ["bounce_detected", null] }] },
    ]

    for (const payload of malformed) {
      await expect(listFilteredEmail({}, {
        fetch: jsonFetch(payload),
      })).resolves.toEqual({
        ok: false,
        error: { message: "邮件接口返回了无法识别的响应。" },
      })
    }

    const result = await listFilteredEmail({}, { fetch: jsonFetch(valid) })
    expect(result).toEqual(valid)
    if (result.ok) {
      expect(result.items[0].reasonCodes).not.toBe(originalReasons)
      originalReasons[0] = "model_unavailable"
      expect(result.items[0].reasonCodes).toEqual(["bounce_detected"])
    }
  })

  it("rejects inherited/accessor metadata without invoking attacker hooks", async () => {
    const getter = vi.fn(() => "mailbox secret")
    const inherited = Object.create({ ingestId: "prototype-ingest" }) as Record<string, unknown>
    Object.assign(inherited, validClientPage().items[0])
    delete inherited.ingestId
    Object.defineProperty(inherited, "subject", { enumerable: true, get: getter })
    const payload = validClientPage()
    payload.items = [inherited as never]

    await expect(listFilteredEmail({}, {
      fetch: jsonFetch(payload),
    })).resolves.toEqual({
      ok: false,
      error: { message: "邮件接口返回了无法识别的响应。" },
    })
    expect(getter).not.toHaveBeenCalled()
  })

  it("queues restore and preserves a stable API error", async () => {
    const responses = [
      new Response(JSON.stringify({
        ok: true,
        restore: {
          ingestId: "ingest/1",
          state: "restore_pending",
          channelAccountId: "account-private",
          mailboxName: "INBOX",
          uidValidity: "private-validity",
          uid: "private-uid",
          authSecret: "credential-secret",
        },
        body: "private body",
        attachments: [{ contents: "secret bytes" }],
      }), { status: 202 }),
      new Response(JSON.stringify({
        ok: false,
        error: { code: "source_expired", message: "原始邮件已超过可恢复期限。" },
      }), { status: 410 }),
      new Response(JSON.stringify({
        ok: false,
        error: { code: "source_mailbox_changed", message: "邮箱状态已变化，无法安全恢复原始邮件。" },
      }), { status: 409 }),
    ]
    const fetchSpy = vi.fn(async () => responses.shift()!)

    await expect(restoreFilteredEmail("ingest/1", {
      apiBaseUrl: "http://aivoya.test",
      fetch: fetchSpy,
    })).resolves.toEqual({
      ok: true,
      restore: { ingestId: "ingest/1", state: "restore_pending" },
    })
    await expect(restoreFilteredEmail("expired", {
      apiBaseUrl: "http://aivoya.test",
      fetch: fetchSpy,
    })).resolves.toEqual({
      ok: false,
      error: { code: "source_expired", message: "原始邮件已超过可恢复期限。" },
    })
    await expect(restoreFilteredEmail("changed", {
      apiBaseUrl: "http://aivoya.test",
      fetch: fetchSpy,
    })).resolves.toEqual({
      ok: false,
      error: { code: "source_mailbox_changed", message: "邮箱状态已变化，无法安全恢复原始邮件。" },
    })
    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      "http://aivoya.test/api/v1/email-classifications/ingest%2F1/restore",
      { method: "POST" },
    )
  })

  it("projects only known safe errors and rejects malformed restore success", async () => {
    const poisonedError = Object.create({ code: "source_expired" }) as Record<string, unknown>
    poisonedError.message = "mailbox credential secret"
    const responses = [
      { ok: false, error: { code: "source_expired", message: "mailbox credential secret", nested: { body: "secret" } }, body: "secret" },
      { ok: false, error: poisonedError, rawHeaders: { authorization: "secret" } },
      { ok: false, error: { code: "unknown_private_code", message: "credential secret" } },
      { ok: true, restore: { ingestId: "ingest-1", state: "restored" }, authSecret: "secret" },
      { ok: true, restore: { ingestId: "", state: "restore_pending" } },
    ]
    const expected = [
      { ok: false, error: { code: "source_expired", message: "原始邮件已超过可恢复期限。" } },
      { ok: false, error: { message: "邮件接口返回了无法识别的响应。" } },
      { ok: false, error: { message: "邮件接口返回了无法识别的响应。" } },
      { ok: false, error: { message: "邮件接口返回了无法识别的响应。" } },
      { ok: false, error: { message: "邮件接口返回了无法识别的响应。" } },
    ]

    for (const [index, payload] of responses.entries()) {
      await expect(restoreFilteredEmail("ingest-1", {
        fetch: jsonFetch(payload),
      })).resolves.toEqual(expected[index])
    }
  })

  it("sanitizes filtered-list errors with the same fixed allow-list", async () => {
    await expect(listFilteredEmail({}, {
      fetch: jsonFetch({
        ok: false,
        error: {
          code: "invalid_pagination",
          message: "credential and mailbox locator secret",
          rawHeaders: { authorization: "secret" },
        },
        attachments: [{ path: "/private/file", contents: "secret" }],
      }),
    })).resolves.toEqual({
      ok: false,
      error: { code: "invalid_pagination", message: "分页参数无效。" },
    })
  })

  it("returns the standard connection failure", async () => {
    const failingFetch = vi.fn(async () => { throw new Error("offline") })

    await expect(listFilteredEmail({}, { fetch: failingFetch })).resolves.toEqual({
      ok: false,
      error: { message: "无法连接邮件服务，请确认服务正在运行后重试。" },
    })
  })
})

function validClientPage(item: Record<string, unknown> = {}) {
  return {
    ok: true,
    items: [{
      ingestId: "ingest-valid",
      senderAddress: "sender@example.com",
      senderName: "Sender",
      subject: "Valid subject",
      receivedAt: null,
      category: "bounce",
      classificationConfidence: 0.99,
      reasonCodes: ["bounce_detected"],
      retentionExpiresAt: "2026-08-29T02:00:00.000Z",
      restoreState: "available",
      ...item,
    }],
    page: 1,
    pageSize: 20,
    total: 1,
    totalPages: 1,
  }
}

function jsonFetch(payload: unknown): typeof fetch {
  return (async () => ({
    async json() { return payload },
  })) as unknown as typeof fetch
}
