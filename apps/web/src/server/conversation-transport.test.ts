import { describe, expect, it, vi } from "vitest"

import {
  ConversationTransportRegistry,
  EmailConversationTransport,
  WhatsAppConversationTransport,
  type ConversationReplyContext,
  type ConversationTransport,
  type WhatsAppConversationReplyRepository,
} from "./conversation-transport"

describe("conversation transport registry", () => {
  it("selects the transport from the persisted conversation channel", async () => {
    const email = transport("email")
    const whatsapp = transport("whatsapp")
    const registry = new ConversationTransportRegistry([email, whatsapp])
    const context = replyContext("email") as ConversationReplyContext & {
      channel: string
      channelAccountId: string
    }
    context.channel = "whatsapp"
    context.channelAccountId = "forged-account"

    const result = await registry.reply(context)

    expect(result).toMatchObject({ status: "sent", channel: "email" })
    expect(email.reply).toHaveBeenCalledOnce()
    expect(whatsapp.reply).not.toHaveBeenCalled()
  })

  it("keeps email delivery synchronous through the registered SMTP sender", async () => {
    const events: string[] = []
    const transport = new EmailConversationTransport(async (context) => {
      events.push(`smtp:${context.conversation.channelAccountId}`)
      return {
        status: "sent",
        channel: "email",
        summary: { sent: 1, skipped: 0, failed: 0, duplicate: false },
      }
    })

    const result = await transport.reply(replyContext("email"))
    events.push("returned")

    expect(result).toMatchObject({ status: "sent", summary: { sent: 1 } })
    expect(events).toEqual(["smtp:email-account", "returned"])
  })
})

describe("WhatsApp conversation transport", () => {
  it("atomically accepts a pending message and send-text job for the persisted account", async () => {
    const acceptPendingSend = vi.fn(async () => ({
      jobId: "job-1",
      jobStatus: "pending" as const,
      conversationId: "conversation-1",
      messageId: "message-1",
      messageStatus: "pending",
    }))
    const repository: WhatsAppConversationReplyRepository = {
      async findOwnedAccount(actor, accountId) {
        return actor.userId === "sales-a" && accountId === "wa-account"
          ? { id: accountId }
          : null
      },
      acceptPendingSend,
    }
    const transport = new WhatsAppConversationTransport(repository, () =>
      new Date("2026-07-31T04:00:00.000Z"))

    const result = await transport.reply(replyContext("whatsapp"))

    expect(result).toEqual({
      status: "queued",
      channel: "whatsapp",
      receipt: {
        jobId: "job-1",
        jobStatus: "pending",
        conversationId: "conversation-1",
        messageId: "message-1",
        messageStatus: "pending",
      },
    })
    expect(acceptPendingSend).toHaveBeenCalledWith({
      accountId: "wa-account",
      externalChatId: "15551234567@c.us",
      recipientHandle: "+15551234567",
      text: "I can share the catalog.",
      idempotencyKey: "reply:conversation-1:reply-1",
      conversationId: "conversation-1",
      createdAt: new Date("2026-07-31T04:00:00.000Z"),
      availableAt: new Date("2026-07-31T04:00:00.000Z"),
      maxAttempts: 5,
    })
  })

  it("passes reply attachments to the pending WhatsApp send", async () => {
    const acceptPendingSend = vi.fn(async () => ({
      jobId: "job-1",
      jobStatus: "pending" as const,
      conversationId: "conversation-1",
      messageId: "message-1",
      messageStatus: "pending",
    }))
    const repository: WhatsAppConversationReplyRepository = {
      async findOwnedAccount() { return { id: "wa-account" } },
      acceptPendingSend,
    }
    const transport = new WhatsAppConversationTransport(repository)
    const context = replyContext("whatsapp")
    context.request.attachments = [{
      filename: "quote.pdf",
      contentType: "application/pdf",
      content: Buffer.from("pdf-bytes"),
    }]

    const result = await transport.reply(context)

    expect(result).toMatchObject({ status: "queued", channel: "whatsapp" })
    expect(acceptPendingSend).toHaveBeenCalledWith(expect.objectContaining({
      text: "I can share the catalog.",
      attachments: [{
        fileName: "quote.pdf",
        mimeType: "application/pdf",
        content: Buffer.from("pdf-bytes"),
      }],
    }))
  })

  it("projects durable replay state instead of always reporting queued", async () => {
    const repository: WhatsAppConversationReplyRepository = {
      async findOwnedAccount() { return { id: "wa-account" } },
      async acceptPendingSend() {
        return {
          jobId: "job-1",
          jobStatus: "completed",
          conversationId: "conversation-1",
          messageId: "message-1",
          messageStatus: "delivered",
        }
      },
    }

    await expect(new WhatsAppConversationTransport(repository).reply(
      replyContext("whatsapp"),
    )).resolves.toMatchObject({ status: "completed", channel: "whatsapp" })
  })

  it("hides an account not owned by the sales actor", async () => {
    const repository: WhatsAppConversationReplyRepository = {
      async findOwnedAccount() { return null },
      acceptPendingSend: vi.fn(),
    }
    const transport = new WhatsAppConversationTransport(repository)

    await expect(transport.reply(replyContext("whatsapp"))).resolves.toEqual({ status: "not-found" })
    expect(repository.acceptPendingSend).not.toHaveBeenCalled()
  })
})

function transport(channel: "email" | "whatsapp"): ConversationTransport {
  return {
    channel,
    reply: vi.fn(async () => ({
      status: channel === "email" ? "sent" as const : "queued" as const,
      channel,
      ...(channel === "email"
        ? { summary: { sent: 1, skipped: 0, failed: 0, duplicate: false } }
        : {
            receipt: {
              jobId: "job-1", jobStatus: "pending", conversationId: "conversation-1",
              messageId: "message-1", messageStatus: "pending",
            },
          }),
    })),
  } as ConversationTransport
}

function replyContext(channel: "email" | "whatsapp"): ConversationReplyContext {
  return {
    actor: { tenantId: "tenant-a", userId: "sales-a", role: "sales" },
    conversation: {
      id: "conversation-1",
      channel,
      channelAccountId: channel === "email" ? "email-account" : "wa-account",
      externalThreadId: channel === "email" ? "imap:thread-1" : "15551234567@c.us",
      customerHandle: channel === "email" ? "buyer@example.com" : "+15551234567",
      customerName: "Buyer",
      customerCompany: "Buyer Co",
      subject: "Catalog",
    },
    request: {
      subject: "Re: Catalog",
      body: "I can share the catalog.",
      recipients: [{
        email: "buyer@example.com",
        fullName: "Buyer",
        company: "Buyer Co",
      }],
      attachments: [],
      idempotencyKey: "reply-1",
    },
  }
}
