import { describe, expect, it } from "vitest"

import {
  inboundReplyCampaignRef,
  parseCampaignMessageRef,
} from "./email-runtime"
import type { ParsedInboundEmail } from "./inbound-email-message"

function inboundReply(overrides: Partial<ParsedInboundEmail>): ParsedInboundEmail {
  return {
    uid: "1",
    uidValidity: "1",
    mailboxName: "INBOX",
    rfcMessageId: "<reply@buyer.example>",
    inReplyTo: "",
    references: [],
    fromName: "Buyer",
    fromAddress: "buyer@example.com",
    toAddress: "seller@szyqai.com",
    subject: "Re: Quote",
    normalizedSubject: "quote",
    classificationMetadata: {
      senderAddress: "buyer@example.com",
      subject: "Re: Quote",
      normalizedSubject: "quote",
      rfcMessageId: "<reply@buyer.example>",
      inReplyTo: "",
      references: [],
      headers: {},
    },
    text: "Yes, interested.",
    receivedAt: new Date("2026-08-24T00:00:00.000Z"),
    attachments: [],
    ...overrides,
  }
}

describe("parseCampaignMessageRef", () => {
  it("parses the aivoya campaign/lead message-id form", () => {
    expect(parseCampaignMessageRef("<aivoya-camp123-lead456@local>")).toEqual({
      campaignId: "camp123",
      leadId: "lead456",
    })
  })

  it("tolerates surrounding whitespace", () => {
    expect(parseCampaignMessageRef("  <aivoya-c-l@aivoya.test>  ")).toEqual({
      campaignId: "c",
      leadId: "l",
    })
  })

  it("ignores unrelated or malformed message-ids", () => {
    expect(parseCampaignMessageRef("<reply@buyer.example>")).toBeNull()
    expect(parseCampaignMessageRef("<aivoya-onlycampaign@local>")).toBeNull()
    expect(parseCampaignMessageRef("aivoya-camp-lead@local")).toBeNull()
    expect(parseCampaignMessageRef("")).toBeNull()
  })
})

describe("inboundReplyCampaignRef", () => {
  it("prefers the direct In-Reply-To parent", () => {
    const ref = inboundReplyCampaignRef(inboundReply({
      inReplyTo: "<aivoya-campA-leadA@local>",
      references: ["<aivoya-campB-leadB@local>", "<aivoya-campA-leadA@local>"],
    }))
    expect(ref).toEqual({ campaignId: "campA", leadId: "leadA" })
  })

  it("falls back to the newest campaign reference when In-Reply-To is absent", () => {
    const ref = inboundReplyCampaignRef(inboundReply({
      inReplyTo: "",
      references: ["<old@thread>", "<aivoya-campC-leadC@local>"],
    }))
    expect(ref).toEqual({ campaignId: "campC", leadId: "leadC" })
  })

  it("returns null when no thread header references one of our sends", () => {
    expect(inboundReplyCampaignRef(inboundReply({
      inReplyTo: "<someone-else@thread>",
      references: ["<another@thread>"],
    }))).toBeNull()
  })
})
