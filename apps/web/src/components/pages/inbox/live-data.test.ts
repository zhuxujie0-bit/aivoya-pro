import { describe, expect, it } from "vitest"

import { mapLiveConversation, preserveSelectedConversation } from "./live-data"
import type { LiveConversationDto } from "@/lib/email/inbox-client"

describe("live Unibox data adapter", () => {
  it("maps live incoming and outgoing messages into the existing view model", () => {
    const conversation = mapLiveConversation(dto())

    expect(conversation).toMatchObject({
      customerId: "conversation-1",
      channel: "email",
      intent: "要资料",
      unread: 1,
      language: "English",
      subject: "Catalog request",
      customerHandle: "postmaster@szyqai.com",
      customer: {
        company: "SZYQAI",
        contact: { name: "Postmaster", title: "Administrator" },
      },
      messages: [
        { id: "incoming-1", from: "customer", original: "Please send the catalog." },
        { id: "outgoing-1", from: "me", text: "We will send it." },
      ],
      draft: {
        paragraphs: ["I can share the catalog."],
        evidence: [{ file: "knowledge-base", type: "record", summary: "A catalog exists.", confidence: 90 }],
      },
    })
  })

  it("creates neutral customer details for an unknown sender", () => {
    const conversation = mapLiveConversation(dto({ customer: undefined, customerCompany: "", customerName: "" }))

    expect(conversation.customer).toMatchObject({
      company: "szyqai.com",
      country: "未知",
      contact: { name: "postmaster@szyqai.com", title: "邮箱联系人" },
      scores: { credibility: 0, maturity: 0, priority: 0 },
    })
  })

  it("preserves a selected live conversation or chooses the newest one", () => {
    const first = mapLiveConversation(dto({ id: "first" }))
    const second = mapLiveConversation(dto({ id: "second" }))

    expect(preserveSelectedConversation("second", [first, second])).toBe("second")
    expect(preserveSelectedConversation("missing", [first, second])).toBe("first")
    expect(preserveSelectedConversation(null, [])).toBeNull()
  })
})

describe("mapLiveConversation channel", () => {
  it("maps linkedin conversations to the linkedin channel", () => {
    expect(mapLiveConversation(dto({ channel: "linkedin" })).channel).toBe("linkedin")
  })
  it("keeps email for email conversations", () => {
    expect(mapLiveConversation(dto({ channel: "email" })).channel).toBe("email")
  })
})

function dto(overrides: Partial<LiveConversationDto> = {}): LiveConversationDto {
  return {
    id: "conversation-1",
    externalThreadId: "thread-1",
    channel: "email",
    subject: "Catalog request",
    customerName: "Postmaster",
    customerCompany: "SZYQAI",
    customerHandle: "postmaster@szyqai.com",
    intent: "要资料",
    language: "English",
    preview: "Please send the catalog.",
    unread: 1,
    aiNote: "Catalog requested.",
    confidence: 0.9,
    lastMessageAt: "2026-07-29T09:00:00.000Z",
    draft: {
      paragraphs: ["I can share the catalog."],
      evidence: [{ claim: "A catalog exists.", confidence: 0.9, providerId: "knowledge-base" }],
    },
    messages: [
      { id: "incoming-1", direction: "incoming", text: "Please send the catalog.", createdAt: "2026-07-29T08:00:00.000Z" },
      { id: "outgoing-1", direction: "outgoing", text: "We will send it.", createdAt: "2026-07-29T08:05:00.000Z" },
    ],
    customer: {
      company: "SZYQAI",
      country: "China",
      city: "Shenzhen",
      contactName: "Postmaster",
      contactTitle: "Administrator",
      stage: "qualified",
      scores: { credibility: 80, maturity: 70, priority: 90 },
    },
    ...overrides,
  }
}
