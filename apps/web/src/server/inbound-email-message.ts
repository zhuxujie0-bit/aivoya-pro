import { simpleParser, type AddressObject } from "mailparser"

export const INBOX_INTENTS = ["询盘", "要资料", "约会议", "砍价", "一般沟通", "投诉"] as const
export type InboxIntent = typeof INBOX_INTENTS[number]

export interface RawInboundEmail {
  uid: string
  uidValidity: string
  mailboxName: "INBOX"
  source: Uint8Array
  internalDate: Date
}

export interface ParsedInboundEmail {
  uid: string
  uidValidity: string
  mailboxName: "INBOX"
  rfcMessageId: string
  inReplyTo: string
  references: string[]
  fromName: string
  fromAddress: string
  toAddress: string
  subject: string
  normalizedSubject: string
  text: string
  receivedAt: Date
  attachments: Array<{ fileName: string; mimeType: string; size: number }>
}

const REPLY_PREFIX = /^\s*(?:re|fw|fwd|答复|回复|转发)\s*[:：]\s*/i
const QUOTED_REPLY_BOUNDARIES = [
  /^\s*-{2,}\s*On\b.+\bwrote\s*-{2,}\s*$/i,
  /^\s*On\b.+\bwrote\s*:?\s*$/i,
  /^\s*在.+写道\s*[:：]\s*$/i,
  /^\s*-{2,}\s*(?:Original Message|Forwarded message|原始邮件|转发邮件)\s*-{2,}\s*$/i,
]

export function normalizeEmailAddress(value: string): string {
  return value.trim().toLowerCase()
}

export function normalizeEmailSubject(value: string): string {
  let normalized = value.trim()
  let previous = ""
  while (normalized !== previous) {
    previous = normalized
    normalized = normalized.replace(REPLY_PREFIX, "").trim()
  }
  return normalized.replace(/\s+/g, " ").toLowerCase()
}

export function orderedThreadCandidates(message: ParsedInboundEmail): string[] {
  const ordered = [message.inReplyTo, ...message.references.slice().reverse()]
  return ordered.filter((value, index) => Boolean(value) && ordered.indexOf(value) === index)
}

export function stripQuotedReply(value: string): string {
  const lines = value.replace(/\r\n?/g, "\n").split("\n")
  let boundary = lines.findIndex((line) => QUOTED_REPLY_BOUNDARIES.some((pattern) => pattern.test(line)))

  if (boundary < 0) {
    boundary = lines.findIndex((line, index) => {
      if (!/^\s*From\s*:/i.test(line)) return false
      const headerBlock = lines.slice(index + 1, index + 6).join("\n")
      return /^\s*(?:Sent|Date)\s*:/im.test(headerBlock)
        && /^\s*(?:To|Subject)\s*:/im.test(headerBlock)
    })
  }

  if (boundary < 0) {
    boundary = lines.findIndex((line, index) => {
      if (!/^\s*>/.test(line)) return false
      return lines.slice(index).every((candidate) => !candidate.trim() || /^\s*>/.test(candidate))
    })
  }

  return lines.slice(0, boundary < 0 ? lines.length : boundary).join("\n").trim()
}

export async function parseInboundEmail(raw: RawInboundEmail): Promise<ParsedInboundEmail> {
  const parsed = await simpleParser(Buffer.from(raw.source))
  const from = firstAddress(parsed.from)
  const to = firstAddress(parsed.to)
  const subject = parsed.subject?.trim() ?? ""
  const references = typeof parsed.references === "string"
    ? [parsed.references]
    : parsed.references ?? []

  return {
    uid: raw.uid,
    uidValidity: raw.uidValidity,
    mailboxName: raw.mailboxName,
    rfcMessageId: parsed.messageId?.trim() ?? "",
    inReplyTo: parsed.inReplyTo?.trim() ?? "",
    references: references.map((value) => value.trim()).filter(Boolean),
    fromName: from.name.trim(),
    fromAddress: normalizeEmailAddress(from.address ?? ""),
    toAddress: normalizeEmailAddress(to.address ?? ""),
    subject,
    normalizedSubject: normalizeEmailSubject(subject),
    text: stripQuotedReply(parsed.text ?? htmlToText(parsed.html)),
    receivedAt: parsed.date ?? raw.internalDate,
    attachments: parsed.attachments.map((attachment) => ({
      fileName: attachment.filename ?? "attachment",
      mimeType: attachment.contentType,
      size: attachment.size,
    })),
  }
}

function firstAddress(value: AddressObject | AddressObject[] | undefined) {
  const addressObject = Array.isArray(value) ? value[0] : value
  return addressObject?.value[0] ?? { name: "", address: "" }
}

function htmlToText(value: string | false | undefined): string {
  if (!value) return ""
  return value
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<\/p\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s+/g, "\n")
}
