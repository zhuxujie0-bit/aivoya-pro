import { afterEach, describe, expect, it, vi } from "vitest"

import { maybeAutonomousReply } from "./inbound-autonomous-reply"
import type { ParsedInboundEmail } from "./inbound-email-message"
import type { PrismaClient } from "@prisma/client"

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

function message(text: string): ParsedInboundEmail {
  return {
    uid: "73",
    uidValidity: "2",
    mailboxName: "INBOX",
    rfcMessageId: "<uid73@test>",
    inReplyTo: "<outbound@test>",
    references: ["<outbound@test>"],
    fromName: "Customer",
    fromAddress: "customer@example.com",
    toAddress: "sales@example.com",
    subject: "Re: Product introduction",
    normalizedSubject: "product introduction",
    classificationMetadata: { headers: {} },
    text,
    receivedAt: new Date("2026-08-28T00:00:00Z"),
    attachments: [],
  }
}

function harness(
  text = "Could you introduce this product to me?",
  attachmentResolver?: NonNullable<Parameters<typeof maybeAutonomousReply>[0]["attachmentResolver"]>,
  options: {
    conversation?: Record<string, unknown> | null
    outgoingCount?: number
    recordCreateThrows?: boolean
  } = {},
) {
  const reply = vi.fn(async () => ({ status: "sent" }))
  const logs: string[] = []
  const records: Array<Record<string, unknown>> = []
  const conversation = options.conversation === null ? null : {
    channel: "email",
    canReply: true,
    subject: "Re: Product introduction",
    customerHandle: "customer@example.com",
    customerName: "Customer",
    customerCompany: "Example Co",
    language: "en",
    ...options.conversation,
  }
  const prisma = {
    message: {
      count: vi.fn(async () => options.outgoingCount ?? 0),
    },
    autonomousReplyRun: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (options.recordCreateThrows) throw new Error("recording is unavailable")
        records.push(data)
        return data
      }),
    },
  } as unknown as PrismaClient
  return {
    reply,
    logs,
    records,
    prisma,
    run: () => maybeAutonomousReply({
      tenantId: "tenant-production",
      conversationId: "conversation-1",
      message: message(text),
      inboundRepository: {
        findLiveConversation: async (actor) => {
          expect(actor).toEqual({ tenantId: "tenant-production", userId: "system:inbox-automation", role: "sales", permissions: ["inbox.read", "inbox.manage"] })
          return conversation
        },
      },
      conversationService: { reply },
      ...(attachmentResolver ? { attachmentResolver } : {}),
      prisma,
      env: {
        NODE_ENV: "production",
        OPENAI_API_KEY: "test-key",
        OPENAI_MODEL: "test-model",
        OPENAI_BASE_URL: "https://llm.test",
      },
      now: () => new Date("2026-08-28T00:00:10Z"),
      log: (line) => logs.push(line),
    }),
  }
}

describe("production autonomous inbox reply", () => {
  it("runs 执笔 → 守衡 → 拾节 with a production-safe service actor", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "Thank you for your interest. I can introduce the product and share the relevant specifications." } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch
    const h = harness()
    await expect(h.run()).resolves.toMatchObject({ status: "sent" })
    expect(h.reply).toHaveBeenCalledOnce()
    expect(h.records).toHaveLength(1)
    expect(h.records[0]).toMatchObject({ status: "sent", reason: null, leadId: null, draftChars: expect.any(Number) })
    expect(h.reply.mock.calls[0]?.[2]).toMatchObject({
      idempotencyKey: "auto:conversation-1:73",
      recipients: [{ email: "customer@example.com" }],
      attachments: [],
    })
    expect(h.logs.some((line) => line.includes("[拾节] sent"))).toBe(true)
  })

  it("passes resolver attachments through conversationService.reply", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "Here is the product information." } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch
    const attachment = {
      filename: "product.png",
      contentType: "image/png",
      content: Buffer.from("image-bytes"),
      size: 11,
    }
    const resolver = vi.fn(async () => ({
      decision: { decision: "ATTACHED", reasons: ["exact_product:product-a"] },
      attachments: [attachment],
    }))
    const h = harness("Please send me a photo.", resolver)
    await expect(h.run()).resolves.toMatchObject({
      status: "sent",
      attachmentDecision: { decision: "ATTACHED", attachmentCount: 1 },
    })
    expect(resolver).toHaveBeenCalledWith({
      tenantId: "tenant-production",
      conversationId: "conversation-1",
      customerText: "Please send me a photo.",
      language: "en",
    })
    expect(h.reply).toHaveBeenCalledWith(
      expect.anything(),
      "conversation-1",
      expect.objectContaining({ attachments: [attachment] }),
    )
  })
  it("holds price/quotation key nodes before writer or SMTP", async () => {
    const fetchSpy = vi.fn()
    globalThis.fetch = fetchSpy as typeof fetch
    const h = harness("Please send your price and formal quotation.")
    await expect(h.run()).resolves.toMatchObject({ status: "held" })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(h.reply).not.toHaveBeenCalled()
    expect(h.logs.some((line) => line.includes("[守衡] HELD"))).toBe(true)
    expect(h.records).toHaveLength(1)
    expect(h.records[0]).toMatchObject({ status: "held", reason: "key-node:pricing(报价/价格)", inboundVerdict: "hold", inboundReason: "key-node:pricing(报价/价格)" })
  })

  it("records not-repliable conversations even without a lead", async () => {
    const h = harness("Hello", undefined, { conversation: null })
    await expect(h.run()).resolves.toEqual({ status: "skipped", reason: "not-repliable" })
    expect(h.records).toHaveLength(1)
    expect(h.records[0]).toMatchObject({ status: "skipped", reason: "not-repliable", leadId: null })
  })

  it("records a 拾节 preflight hold before calling 执笔", async () => {
    const fetchSpy = vi.fn()
    globalThis.fetch = fetchSpy as typeof fetch
    const h = harness("Please introduce the product.", undefined, { outgoingCount: 20 })
    await expect(h.run()).resolves.toMatchObject({ status: "held" })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(h.records[0]).toMatchObject({
      status: "held",
      reason: "cap-conversation:20>=20",
      inboundVerdict: "allow",
      sendPreflightOk: false,
      sendPreflightReason: "cap-conversation:20>=20",
    })
  })

  it("records a 执笔 reply-unavailable outcome", async () => {
    globalThis.fetch = vi.fn(async () => new Response("unavailable", { status: 503 })) as typeof fetch
    const h = harness()
    await expect(h.run()).resolves.toEqual({ status: "skipped", reason: "reply-unavailable" })
    expect(h.records[0]).toMatchObject({ status: "skipped", reason: "reply-unavailable", sendPreflightOk: true, draftLanguage: "en" })
  })

  it("keeps the blocked draft body in the run record", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "We guarantee a 50% improvement for every customer." } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch
    const h = harness()
    const outcome = await h.run()
    expect(outcome).toMatchObject({ status: "held" })
    expect(h.records[0]).toMatchObject({
      status: "held",
      draftVerdict: "hold",
      draftBody: "We guarantee a 50% improvement for every customer.",
      draftChars: 50,
      draftReason: expect.stringContaining("draft-leak"),
    })
  })

  it("does not change the reply result when run recording fails", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "Thank you for your interest." } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch
    const h = harness("Hello", undefined, { recordCreateThrows: true })
    await expect(h.run()).resolves.toMatchObject({ status: "sent" })
    expect(h.reply).toHaveBeenCalledOnce()
  })
})
