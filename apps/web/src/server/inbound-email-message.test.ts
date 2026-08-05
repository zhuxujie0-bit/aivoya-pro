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
