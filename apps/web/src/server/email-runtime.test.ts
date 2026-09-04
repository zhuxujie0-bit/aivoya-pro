import { afterEach, describe, expect, it, vi } from "vitest"

import { createEmailRuntime, isEmailApiPath } from "./email-runtime"
import type { ChannelAccountRecord } from "./email-service"
import type { ConversationDraftRepository } from "./inbound-email-prisma-repository"
import type { RequestActor } from "./request-actor"

describe("email runtime scheduler", () => {
  afterEach(() => vi.useRealTimers())

  it("runs every 60 seconds, prevents overlap, and stops cleanly", async () => {
    vi.useFakeTimers()
    let release: (() => void) | undefined
    const syncAccount = vi.fn(() => new Promise<void>((resolve) => { release = resolve }))
    const inboundRepository = {
      async listSyncableAccounts() { return [account()] },
      async listLiveConversations() { return [] },
      async findLiveConversation() { return null },
    } as unknown as ConversationDraftRepository
    const runtime = createEmailRuntime({
      inboundRepository,
      listSyncTenantIds: async () => ["default"],
      syncAccount: async (mailbox) => {
        await syncAccount()
        return { accountId: mailbox.id, imported: 0, duplicates: 0, failed: 0, drafted: 0 }
      },
      env: { IMAP_SYNC_INTERVAL_SECONDS: "60" },
      actorResolver: { async resolve() { return { tenantId: "default", userId: "development-user", role: "sales" } } },
    })

    runtime.start()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(syncAccount).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(syncAccount).toHaveBeenCalledTimes(1)

    release?.()
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(syncAccount).toHaveBeenCalledTimes(2)

    release?.()
    await runtime.stop()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(syncAccount).toHaveBeenCalledTimes(2)
  })

  it("catches scheduled sync failures and logs only a fixed safe event", async () => {
    vi.useFakeTimers()
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    try {
      const runtime = createEmailRuntime({
        inboundRepository: {
          async listSyncableAccounts() { return [] },
        } as unknown as ConversationDraftRepository,
        listSyncTenantIds: async () => { throw new Error("postgresql://user:secret@internal") },
        env: { IMAP_SYNC_INTERVAL_SECONDS: "60" },
        actorResolver: { async resolve() { return { tenantId: "default", userId: "development-user", role: "sales" } } },
      })

      runtime.start()
      await vi.advanceTimersByTimeAsync(60_000)
      await Promise.resolve()

      expect(error).toHaveBeenCalledWith(JSON.stringify({
        event: "email.sync.failed",
        safeCode: "EMAIL_SYNC_FAILED",
      }))
      expect(error.mock.calls.flat().join(" ")).not.toContain("secret")
      await runtime.stop()
    } finally {
      error.mockRestore()
    }
  })

  it("resolves the actor once and forwards it to the browser-facing conversation query", async () => {
    const actor: RequestActor = { tenantId: "tenant-a", userId: "sales-a", role: "sales" }
    const resolve = vi.fn(async () => actor)
    const listLiveConversations = vi.fn(async (resolvedActor: RequestActor) => {
      expect(resolvedActor).toEqual(actor)
      return []
    })
    const runtime = createEmailRuntime({
      actorResolver: { resolve },
      inboundRepository: { listLiveConversations, async findLiveConversation() { return null } } as unknown as ConversationDraftRepository,
    })

    const response = await runtime.handle(new Request("http://aivoya.test/api/v1/conversations"))

    expect(response.status).toBe(200)
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(listLiveConversations).toHaveBeenCalledWith(actor)
  })

  it("wires translation and per-user state endpoints to the actor-scoped repository", async () => {
    const actor: RequestActor = { tenantId: "tenant-a", userId: "sales-a", role: "sales" }
    const translationProvider = vi.fn(async () => "你好")
    const saveMessageTranslation = vi.fn(async (input) => ({
      id: input.messageId,
      originalText: input.originalText,
      translatedText: input.translatedText,
      translatedLanguage: input.translatedLanguage,
      translationSourceHash: input.translationSourceHash,
      translatedAt: input.translatedAt,
    }))
    const updateConversationUserState = vi.fn(async () => ({ starred: true, read: false, archived: false }))
    const inboundRepository = {
      async findMessageForTranslation(resolvedActor: RequestActor) {
        expect(resolvedActor).toEqual(actor)
        return {
          id: "message-1",
          originalText: "Hello",
          translatedText: null,
          translatedLanguage: null,
          translationSourceHash: null,
          translatedAt: null,
        }
      },
      saveMessageTranslation,
      updateConversationUserState,
      async listLiveConversations() { return [] },
      async findLiveConversation() { return null },
    } as unknown as ConversationDraftRepository
    const runtime = createEmailRuntime({
      actorResolver: { async resolve() { return actor } },
      inboundRepository,
      translationProvider,
      now: () => new Date("2026-09-03T09:00:00.000Z"),
    })

    const translation = await runtime.handle(new Request(
      "http://aivoya.test/api/v1/conversations/conversation-1/messages/message-1/translate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetLanguage: "zh-CN" }),
      },
    ))
    const state = await runtime.handle(new Request(
      "http://aivoya.test/api/v1/conversations/conversation-1/state",
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ starred: true }),
      },
    ))

    expect(translation.status).toBe(200)
    expect(await translation.json()).toMatchObject({ ok: true, translation: { translatedText: "你好", cached: false } })
    expect(translationProvider).toHaveBeenCalledWith({ text: "Hello", targetLanguage: "zh-CN" })
    expect(state.status).toBe(200)
    expect(updateConversationUserState).toHaveBeenCalledWith(actor, "conversation-1", { starred: true })
  })

  it("uses the resolved admin tenant for channel-account reads", async () => {
    const actor: RequestActor = { tenantId: "tenant-a", userId: "admin-a", role: "admin" }
    const resolve = vi.fn(async () => actor)
    const listChannelAccounts = vi.fn(async (tenantId: string) => {
      expect(tenantId).toBe("tenant-a")
      return []
    })
    const runtime = createEmailRuntime({
      actorResolver: { resolve },
      repository: {
        ...emailRepositoryStub(),
        listChannelAccounts,
      },
    })

    const response = await runtime.handle(new Request("http://aivoya.test/api/v1/channel-accounts"))

    expect(response.status).toBe(200)
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(listChannelAccounts).toHaveBeenCalledWith("tenant-a")
  })

  it("syncs every configured account under its owning tenant", async () => {
    const tenantA = account({ id: "account-a", tenantId: "tenant-a" })
    const tenantB = account({ id: "account-b", tenantId: "tenant-b" })
    const listedTenants: string[] = []
    const synced: string[] = []
    const runtime = createEmailRuntime({
      listSyncTenantIds: async () => ["tenant-b", "tenant-a", "tenant-b"],
      inboundRepository: {
        async listSyncableAccounts(tenantId: string) {
          listedTenants.push(tenantId)
          return tenantId === "tenant-a" ? [tenantA] : [tenantB]
        },
      } as unknown as ConversationDraftRepository,
      syncAccount: async (mailbox) => {
        synced.push(`${mailbox.tenantId}:${mailbox.id}`)
        return { accountId: mailbox.id, imported: 0, duplicates: 0, failed: 0, drafted: 0 }
      },
      actorResolver: { async resolve() { return { tenantId: "tenant-a", userId: "admin-a", role: "admin" } } },
    })

    await runtime.syncNow()

    expect(listedTenants).toEqual(["tenant-a", "tenant-b"])
    expect(synced).toEqual(["tenant-a:account-a", "tenant-b:account-b"])
  })

  it("limits an actor-triggered IMAP sync to that actor's tenant", async () => {
    const listedTenants: string[] = []
    const runtime = createEmailRuntime({
      listSyncTenantIds: async () => ["tenant-a", "tenant-b"],
      inboundRepository: {
        async listSyncableAccounts(tenantId: string) {
          listedTenants.push(tenantId)
          return []
        },
      } as unknown as ConversationDraftRepository,
      actorResolver: { async resolve() { return { tenantId: "tenant-a", userId: "admin-a", role: "admin" } } },
    })

    const response = await runtime.handle(new Request("http://aivoya.test/api/v1/email-sync", { method: "POST" }))

    expect(response.status).toBe(200)
    expect(listedTenants).toEqual(["tenant-a"])
  })

  it("fails production construction when the email credential key is missing", () => {
    expect(() => createEmailRuntime({
      env: { NODE_ENV: "production" },
      actorResolver: { async resolve() { return { tenantId: "tenant-a", userId: "admin-a", role: "admin" } } },
    })).toThrow("EMAIL_CREDENTIAL_KEY must be configured in production")
  })

  it("resolves the actor once and routes a WhatsApp conversation reply through durable acceptance", async () => {
    const actor: RequestActor = { tenantId: "tenant-a", userId: "sales-a", role: "sales" }
    const resolve = vi.fn(async () => actor)
    const findLiveConversation = vi.fn(async (resolvedActor: RequestActor, conversationId: string) => {
      expect(resolvedActor).toEqual(actor)
      expect(conversationId).toBe("conversation-1")
      return {
        id: conversationId,
        channel: "whatsapp" as const,
        status: "open",
        channelAccountId: "wa-account",
        ownerUserId: "sales-a",
        canReply: true,
        externalThreadId: "15551234567@c.us",
        customerHandle: "+15551234567",
        customerName: "Buyer",
        customerCompany: "Buyer Co",
        subject: "",
        intent: "一般沟通" as const,
        language: "English",
        preview: "Hello",
        unread: 1,
        aiNote: "",
        confidence: 0,
        lastMessageAt: "2026-07-31T05:00:00.000Z",
        draft: null,
        messages: [],
      }
    })
    const acceptPendingSend = vi.fn(async () => ({
      jobId: "job-1",
      jobStatus: "pending" as const,
      conversationId: "conversation-1",
      messageId: "message-1",
      messageStatus: "pending",
    }))
    const runtime = createEmailRuntime({
      actorResolver: { resolve },
      inboundRepository: {
        findLiveConversation,
        async listLiveConversations() { return [] },
      } as unknown as ConversationDraftRepository,
      whatsappRepository: {
        async findOwnedAccount() { return { id: "wa-account" } },
        acceptPendingSend,
      },
      whatsappRuntime: { async handle() { return new Response(null, { status: 404 }) } },
      now: () => new Date("2026-07-31T05:00:00.000Z"),
    })

    const response = await runtime.handle(new Request(
      "http://aivoya.test/api/v1/conversations/conversation-1/reply",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "reply-1" },
        body: JSON.stringify({ body: "Queued reply", recipients: [] }),
      },
    ))

    expect(response.status).toBe(202)
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(findLiveConversation).toHaveBeenCalledOnce()
    expect(acceptPendingSend).toHaveBeenCalledOnce()
  })

  it("fails during production construction without an authenticated resolver", () => {
    expect(() => createEmailRuntime({ env: { NODE_ENV: "production" } }))
      .toThrow("Production requires an authenticated actor resolver")
  })

  it("composes WhatsApp routes beside email without consuming search or buyer routes", async () => {
    expect(isEmailApiPath("/api/v1/channel-accounts")).toBe(true)
    expect(isEmailApiPath("/api/v1/whatsapp/accounts")).toBe(true)
    expect(isEmailApiPath("/api/v1/search-jobs")).toBe(false)
    expect(isEmailApiPath("/api/v1/buyer-intelligence/searches")).toBe(false)

    const whatsappHandle = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      accounts: [],
    }), {
      headers: { "Content-Type": "application/json" },
    }))
    const runtime = createEmailRuntime({
      actorResolver: {
        async resolve() {
          return { tenantId: "tenant-a", userId: "sales-a", role: "sales" }
        },
      },
      whatsappRuntime: { handle: whatsappHandle },
    })
    const request = new Request("http://aivoya.test/api/v1/whatsapp/accounts")

    const response = await runtime.handle(request)

    expect(response.status).toBe(200)
    expect(whatsappHandle).toHaveBeenCalledWith(request)
  })
})

describe("email runtime reply dispatch", () => {
  function replyRequest(conversationId: string): Request {
    return new Request(`http://localhost/api/v1/conversations/${conversationId}/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "好的，明天发您资料。" }),
    })
  }

  it("delegates linkedin conversation replies to the linkedin handler", async () => {
    const linkedinReply = vi.fn(async () => new Response(JSON.stringify({ ok: true, summary: { sent: 1 } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }))
    const inboundRepository = {
      async findLiveConversation() { return liveConversation("linkedin") },
      async listLiveConversations() { return [] },
    } as unknown as ConversationDraftRepository
    const runtime = createEmailRuntime({
      inboundRepository,
      linkedinReply,
      actorResolver: { async resolve() { return { tenantId: "default", userId: "development-user", role: "sales" } } },
    })

    const request = replyRequest("conv-1")
    const response = await runtime.handle(request)

    expect(linkedinReply).toHaveBeenCalledWith("conv-1", request)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.summary.sent).toBe(1)
  })

  it("does not delegate email conversation replies", async () => {
    const linkedinReply = vi.fn(async () => new Response(JSON.stringify({ ok: true })))
    const inboundRepository = {
      async findLiveConversation() { return liveConversation("email") },
      async listLiveConversations() { return [] },
    } as unknown as ConversationDraftRepository
    const runtime = createEmailRuntime({
      inboundRepository,
      linkedinReply,
      actorResolver: { async resolve() { return { tenantId: "default", userId: "development-user", role: "sales" } } },
    })

    await runtime.handle(replyRequest("conv-2"))

    expect(linkedinReply).not.toHaveBeenCalled()
  })
})

function liveConversation(channel: "email" | "linkedin") {
  return {
    id: "conv-1",
    externalThreadId: "thread-1",
    channel,
    status: "open",
    channelAccountId: channel === "email" ? "email-account" : null,
    ownerUserId: null,
    canReply: true,
    subject: "Hello",
    customerName: "Buyer",
    customerCompany: "Buyer Co",
    customerHandle: channel === "email" ? "buyer@example.com" : "https://linkedin.com/in/buyer",
    intent: "一般沟通" as const,
    language: "English",
    preview: "Hello",
    unread: 0,
    aiNote: "",
    confidence: 0,
    lastMessageAt: "2026-07-31T05:00:00.000Z",
    draft: null,
    messages: [],
  }
}

function account(overrides: Partial<ChannelAccountRecord> = {}): ChannelAccountRecord {
  const now = new Date("2026-07-29T09:00:00.000Z")
  return {
    id: "account-1", tenantId: "default", provider: "alibaba-mail",
    email: "winston@szyqai.com", displayName: "Winston", status: "connected", authMode: "smtp",
    smtpHost: "smtp.qiye.aliyun.com", smtpPort: 465, imapHost: "imap.qiye.aliyun.com", imapPort: 993,
    security: "ssl", username: "winston@szyqai.com", encryptedSecret: "encrypted",
    dailyLimit: 40, minDelayMinutes: 6, replySyncEnabled: true, sentToday: 0, sentTodayDate: "",
    lastSentAt: null, timezone: "Asia/Shanghai", lastError: null, lastTestAt: now, createdAt: now, updatedAt: now,
    ...overrides,
  }
}

function emailRepositoryStub() {
  return {
    async listChannelAccounts() { return [] },
    async findChannelAccount() { return null },
    async upsertChannelAccount() { throw new Error("not implemented") },
    async getConnectedChannelAccount() { return null },
    async updateChannelAccountTested() {},
    async markChannelAccountError() {},
    async incrementSentToday() {},
    async isSuppressed() { return false },
    async isDuplicateSend() { return false },
    async getSendIdempotencyState() { return null },
    async reserveSendIdempotency() { throw new Error("not implemented") },
    async saveSendIdempotency() {},
    async markSendIdempotencyManualReview() { return false },
    async recordSendAttempt() {},
    async recordOutboundMessage() {},
    async listMessages() { return [] },
  }
}
