import { describe, expect, it, vi } from "vitest"

import {
  ConversationService,
  type ConversationReplyRepository,
} from "./conversation-service"
import {
  ConversationTransportRegistry,
  type ConversationTransport,
} from "./conversation-transport"
import type { RequestActor } from "./request-actor"

describe("conversation reply service", () => {
  it("routes from the stored channel and account even when input tries to forge both", async () => {
    const email = transport("email")
    const whatsapp = transport("whatsapp")
    const service = new ConversationService(repository(conversation("email")), new ConversationTransportRegistry([
      email,
      whatsapp,
    ]))

    const result = await service.reply(salesActor(), "conversation-1", {
      subject: "Re: Catalog",
      body: "Attached.",
      recipients: [{ leadId: "forged-lead", email: "attacker@example.com", fullName: "Attacker", company: "Forged Co" }],
      attachments: [],
      idempotencyKey: "reply-1",
      ...({ channel: "whatsapp", channelAccountId: "forged-account" } as Record<string, unknown>),
    })

    expect(result).toMatchObject({ status: "sent", channel: "email" })
    expect(email.reply).toHaveBeenCalledWith(expect.objectContaining({
      conversation: expect.objectContaining({ channel: "email", channelAccountId: "email-account" }),
      request: expect.objectContaining({
        recipients: [{ leadId: "lead-1", email: "buyer@example.com", fullName: "Buyer", company: "Buyer Co" }],
      }),
    }))
    expect(whatsapp.reply).not.toHaveBeenCalled()
  })

  it("rejects an email conversation whose persisted recipient is missing", async () => {
    const email = transport("email")
    const service = new ConversationService(
      repository({ ...conversation("email"), customerHandle: "not-an-email" }),
      new ConversationTransportRegistry([email]),
    )

    const result = await service.reply(salesActor(), "conversation-1", replyInput())

    expect(result).toEqual({
      status: "invalid",
      code: "conversation_recipient_missing",
      message: "该会话没有可用邮箱",
    })
    expect(email.reply).not.toHaveBeenCalled()
  })

  it("allows a tenant admin to reply to a replyable email conversation", async () => {
    const email = transport("email")
    const service = new ConversationService(repository(conversation("email")), new ConversationTransportRegistry([email]))
    const result = await service.reply({ tenantId: "tenant-a", userId: "admin-a", role: "admin" }, "conversation-1", replyInput())
    expect(result).toMatchObject({ status: "sent", channel: "email" })
    expect(email.reply).toHaveBeenCalledOnce()
  })

  it("keeps viewer roles blocked even when a repository marks the conversation replyable", async () => {
    const email = transport("email")
    const service = new ConversationService(repository(conversation("email")), new ConversationTransportRegistry([email]))
    expect(await service.reply({ tenantId: "tenant-a", userId: "reviewer-a", role: "viewer" }, "conversation-1", replyInput())).toEqual({ status: "forbidden" })
    expect(email.reply).not.toHaveBeenCalled()
  })

  it("returns forbidden for an admin-visible read-only conversation", async () => {
    const email = transport("email")
    const service = new ConversationService(
      repository({ ...conversation("email"), canReply: false }),
      new ConversationTransportRegistry([email]),
    )

    const result = await service.reply(
      { tenantId: "tenant-a", userId: "admin-a", role: "admin" },
      "conversation-1",
      replyInput(),
    )

    expect(result).toEqual({ status: "forbidden" })
    expect(email.reply).not.toHaveBeenCalled()
  })

  it("returns not found when actor scoping hides another owner or tenant", async () => {
    const email = transport("email")
    const service = new ConversationService(repository(null), new ConversationTransportRegistry([email]))

    const result = await service.reply(salesActor(), "hidden-conversation", replyInput())

    expect(result).toEqual({ status: "not-found" })
    expect(email.reply).not.toHaveBeenCalled()
  })

  it("routes attachments for a persisted WhatsApp conversation to the transport", async () => {
    const whatsapp = transport("whatsapp")
    const service = new ConversationService(
      repository(conversation("whatsapp")),
      new ConversationTransportRegistry([whatsapp]),
    )

    const result = await service.reply(salesActor(), "conversation-1", {
      ...replyInput(),
      attachments: [{
        filename: "catalog.pdf",
        contentType: "application/pdf",
        content: Buffer.from("catalog"),
      }],
    })

    expect(result).toMatchObject({ status: "queued", channel: "whatsapp" })
    expect(whatsapp.reply).toHaveBeenCalledWith(expect.objectContaining({
      request: expect.objectContaining({
        attachments: [expect.objectContaining({ filename: "catalog.pdf" })],
      }),
    }))
  })
})

function repository(
  found: ReturnType<typeof conversation> | null,
): ConversationReplyRepository {
  return {
    async findConversation() {
      return found
    },
  }
}

function transport(channel: "email" | "whatsapp"): ConversationTransport {
  return {
    channel,
    reply: vi.fn(async () => channel === "email"
      ? {
          status: "sent" as const,
          channel,
          summary: { sent: 1, skipped: 0, failed: 0, duplicate: false },
        }
      : {
          status: "queued" as const,
          channel,
          receipt: {
            jobId: "job-1", jobStatus: "pending" as const, conversationId: "conversation-1",
            messageId: "message-1", messageStatus: "pending",
          },
        }),
  }
}

function conversation(channel: "email" | "whatsapp") {
  return {
    id: "conversation-1",
    leadId: "lead-1",
    channel,
    channelAccountId: channel === "email" ? "email-account" : "wa-account",
    externalThreadId: channel === "email" ? "imap:thread-1" : "15551234567@c.us",
    customerHandle: channel === "email" ? "buyer@example.com" : "+15551234567",
    customerName: "Buyer",
    customerCompany: "Buyer Co",
    subject: "Catalog",
    canReply: true,
  }
}

function salesActor(): RequestActor {
  return { tenantId: "tenant-a", userId: "sales-a", role: "sales" }
}

function replyInput() {
  return {
    subject: "Re: Catalog",
    body: "I can share the catalog.",
    recipients: [{ email: "buyer@example.com", fullName: "Buyer", company: "Buyer Co" }],
    attachments: [],
    idempotencyKey: "reply-1",
  }
}
