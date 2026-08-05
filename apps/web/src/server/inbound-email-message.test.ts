import { describe, expect, it } from "vitest"

import {
  normalizeEmailAddress,
  normalizeEmailSubject,
  orderedThreadCandidates,
  parseInboundEmail,
  type ParsedInboundEmail,
  type RawInboundEmail,
} from "./inbound-email-message"

describe("inbound email message", () => {
  it("normalizes mailbox addresses and repeated localized reply prefixes", () => {
    expect(normalizeEmailAddress(" PostMaster@SZYQAI.com ")).toBe("postmaster@szyqai.com")
    expect(normalizeEmailSubject("Re: 答复:  RE:  Aivoya E2E ")).toBe("aivoya e2e")
  })

  it("orders direct and referenced message ids for header-first threading", () => {
    const message = {
      inReplyTo: "<parent@example>",
      references: ["<root@example>", "<parent@example>"],
    } as ParsedInboundEmail

    expect(orderedThreadCandidates(message)).toEqual(["<parent@example>", "<root@example>"])
  })

  it("parses a MIME message without retaining attachment contents", async () => {
    const raw = rawEmail([
      "From: Postmaster <PostMaster@SZYQAI.com>",
      "To: Winston <winston@szyqai.com>",
      "Subject: Re: Aivoya E2E",
      "Message-ID: <reply-1@szyqai.com>",
      "In-Reply-To: <sent-1@szyqai.com>",
      "References: <root@szyqai.com> <sent-1@szyqai.com>",
      "Date: Wed, 29 Jul 2026 09:00:00 +0800",
      "MIME-Version: 1.0",
      "Content-Type: multipart/mixed; boundary=mail-boundary",
      "",
      "--mail-boundary",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Please send the catalog.",
      "",
      "",
      "---- On Wed, 29 Jul 2026 17:31:59 +0800 winston@szyqai.com wrote ----",
      "",
      "Original message with timestamp and sender details.",
      "--mail-boundary",
      "Content-Type: application/pdf; name=request.pdf",
      "Content-Disposition: attachment; filename=request.pdf",
      "Content-Transfer-Encoding: base64",
      "",
      "dGVzdA==",
      "--mail-boundary--",
      "",
    ].join("\r\n"))

    const parsed = await parseInboundEmail(raw)

    expect(parsed).toMatchObject({
      uid: "42",
      uidValidity: "9001",
      mailboxName: "INBOX",
      rfcMessageId: "<reply-1@szyqai.com>",
      inReplyTo: "<sent-1@szyqai.com>",
      references: ["<root@szyqai.com>", "<sent-1@szyqai.com>"],
      fromName: "Postmaster",
      fromAddress: "postmaster@szyqai.com",
      toAddress: "winston@szyqai.com",
      subject: "Re: Aivoya E2E",
      normalizedSubject: "aivoya e2e",
      text: "Please send the catalog.",
      attachments: [{ fileName: "request.pdf", mimeType: "application/pdf", size: 4 }],
    })
    expect(JSON.stringify(parsed)).not.toContain("dGVzdA==")
    expect(JSON.stringify(parsed)).not.toContain("test")
  })

  it("keeps only allow-listed headers in classification metadata", async () => {
    const parsed = await parseInboundEmail(rawEmail([
      "From: Buyer < Buyer@Example.com >",
      "To: Sales <sales@aivoya.example>",
      "Subject: Re:  Need a quote ",
      "Message-ID: <buyer-reply@example.com>",
      "In-Reply-To: <campaign-message@example.com>",
      "References: <root@example.com> <campaign-message@example.com>",
      "List-ID: <newsletter.example.com>",
      "List-Unsubscribe: <mailto:unsubscribe@example.com?token=super-secret>",
      "Precedence: bulk",
      "Auto-Submitted: auto-generated",
      "Delivery-Status: recipient=victim@example.net; failed",
      "X-Campaign-ID: campaign-42",
      "X-Campaign-Name: Spring launch",
      "X-Not-For-Classification: private-value",
      "",
      "Please quote 500 units.",
    ].join("\r\n")))

    expect(parsed.classificationMetadata).toEqual({
      senderAddress: "buyer@example.com",
      subject: "Re:  Need a quote",
      normalizedSubject: "need a quote",
      rfcMessageId: "<buyer-reply@example.com>",
      inReplyTo: "<campaign-message@example.com>",
      references: ["<root@example.com>", "<campaign-message@example.com>"],
      headers: {
        listId: true,
        listUnsubscribe: true,
        precedence: "bulk",
        autoSubmitted: "auto-generated",
        deliveryStatus: "failed",
        campaignId: "campaign-42",
      },
    })
    const serialized = JSON.stringify(parsed.classificationMetadata)
    expect(serialized).not.toContain("newsletter.example.com")
    expect(serialized).not.toContain("unsubscribe@example.com")
    expect(serialized).not.toContain("super-secret")
    expect(serialized).not.toContain("victim@example.net")
    expect(serialized).not.toContain("sales@aivoya.example")
    expect(serialized).not.toContain("Spring launch")
    expect(serialized).not.toContain("private-value")
  })

  it.each([
    ["bearer-like", "Bearer_secret-token"],
    ["over 64 characters", "campaign_identifier_that_is_intentionally_longer_than_sixty_four_characters"],
  ])("drops campaign identifiers that are %s", async (_caseName, campaignId) => {
    const parsed = await parseInboundEmail(rawEmail([
      "From: Buyer <buyer@example.com>",
      "To: Sales <sales@aivoya.example>",
      "Subject: Quote request",
      `X-Campaign-ID: ${campaignId}`,
      "",
      "Please quote 500 units.",
    ].join("\r\n")))

    expect(parsed.classificationMetadata.headers.campaignId).toBeUndefined()
    expect(JSON.stringify(parsed.classificationMetadata)).not.toContain(campaignId)
  })
})

function rawEmail(source: string): RawInboundEmail {
  return {
    uid: "42",
    uidValidity: "9001",
    mailboxName: "INBOX",
    source: new TextEncoder().encode(source),
    internalDate: new Date("2026-07-29T01:00:00.000Z"),
  }
}
