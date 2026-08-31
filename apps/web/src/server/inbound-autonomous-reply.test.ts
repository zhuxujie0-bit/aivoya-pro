import { afterEach, describe, expect, it, vi } from "vitest"

import { maybeAutonomousReply } from "./inbound-autonomous-reply"
import type { ParsedInboundEmail } from "./inbound-email-message"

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

function harness(text = "Could you introduce this product to me?", attachmentResolver?: NonNullable<Parameters<typeof maybeAutonomousReply>[0]["attachmentResolver"]>) {
  const reply = vi.fn(async () => ({ status: "sent" }))
  const logs: string[] = []
  return {
    reply,
    logs,
    run: () => maybeAutonomousReply({
      tenantId: "tenant-production",
      conversationId: "conversation-1",
      message: message(text),
      inboundRepository: {
        findLiveConversation: async (actor) => {
          expect(actor).toEqual({ tenantId: "tenant-production", userId: "system:inbox-automation", role: "sales", permissions: ["inbox.read", "inbox.manage"] })
          return {
            channel: "email",
            canReply: true,
            subject: "Re: Product introduction",
            customerHandle: "customer@example.com",
            customerName: "Customer",
            customerCompany: "Example Co",
            language: "en",
          }
        },
      },
      conversationService: { reply },
      ...(attachmentResolver ? { attachmentResolver } : {}),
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
  })
})
