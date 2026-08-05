import { afterEach, describe, expect, it, vi } from "vitest"

import { createEmailRuntime } from "./email-runtime"
import type { ChannelAccountRecord } from "./email-service"
import type { InboundEmailRepository } from "./inbound-email-prisma-repository"
import type { SyncInboundEmailRepository } from "./inbound-email-sync"

describe("email runtime scheduler", () => {
  afterEach(() => vi.useRealTimers())

  it("runs every 60 seconds, prevents overlap, and stops cleanly", async () => {
    vi.useFakeTimers()
    let release: (() => void) | undefined
    const syncAccount = vi.fn(() => new Promise<void>((resolve) => { release = resolve }))
    const inboundRepository = {
      async listSyncableAccounts() { return [account()] },
      async listLiveConversations() { return [] },
    } as unknown as SyncInboundEmailRepository
    const runtime = createEmailRuntime({
      inboundRepository,
      syncAccount: async (mailbox) => {
        await syncAccount()
        return { accountId: mailbox.id, imported: 0, duplicates: 0, failed: 0, drafted: 0 }
      },
      env: { IMAP_SYNC_INTERVAL_SECONDS: "60" },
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
      async getConversationChannel() { return "linkedin" },
      async listLiveConversations() { return [] },
    } as unknown as InboundEmailRepository
    const runtime = createEmailRuntime({ inboundRepository, linkedinReply })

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
      async getConversationChannel() { return "email" },
      async listLiveConversations() { return [] },
    } as unknown as InboundEmailRepository
    const runtime = createEmailRuntime({ inboundRepository, linkedinReply })

    await runtime.handle(replyRequest("conv-2"))

    expect(linkedinReply).not.toHaveBeenCalled()
  })
})

function account(): ChannelAccountRecord {
  const now = new Date("2026-07-29T09:00:00.000Z")
  return {
    id: "account-1", tenantId: "default", provider: "alibaba-mail",
    email: "winston@szyqai.com", displayName: "Winston", status: "connected", authMode: "smtp",
    smtpHost: "smtp.qiye.aliyun.com", smtpPort: 465, imapHost: "imap.qiye.aliyun.com", imapPort: 993,
    security: "ssl", username: "winston@szyqai.com", encryptedSecret: "encrypted",
    dailyLimit: 40, minDelayMinutes: 6, replySyncEnabled: true, sentToday: 0, sentTodayDate: "",
    lastSentAt: null, timezone: "Asia/Shanghai", lastError: null, lastTestAt: now, createdAt: now, updatedAt: now,
  }
}
