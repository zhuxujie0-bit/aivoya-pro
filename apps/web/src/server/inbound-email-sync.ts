import { decryptEmailSecret, type ChannelAccountRecord } from "./email-service"
import { classifyAndDraftInbound, type ConversationEvidenceContext, type InboundAiEnv, type InboundAiResult } from "./inbound-email-ai"
import { parseInboundEmail, type InboxIntent, type ParsedInboundEmail, type RawInboundEmail } from "./inbound-email-message"
import type { EmailSyncStateRecord, InboundEmailRepository } from "./inbound-email-prisma-repository"

export interface ImapFetchRequest {
  since?: Date
  uids: string[]
  greaterThanUid?: string
}

export interface ImapMailboxSession {
  uidValidity: string
  fetch(request: ImapFetchRequest): AsyncIterable<RawInboundEmail>
  close(): Promise<void>
}

export interface ImapTransport {
  connect(account: ChannelAccountRecord, secret: string): Promise<ImapMailboxSession>
}

export interface EmailSyncSummary {
  accountId: string
  imported: number
  duplicates: number
  failed: number
  drafted: number
  error?: string
}

export interface SyncInboundEmailRepository extends InboundEmailRepository {
  loadConversationMessages(conversationId: string): Promise<Array<{ direction: "incoming" | "outgoing"; text: string }>>
  loadEvidenceForSender(tenantId: string, sender: string): Promise<ConversationEvidenceContext>
  saveAiDraft(input: {
    conversationId: string
    intent: InboxIntent
    confidence: number
    language: string
    aiNote: string
    paragraphs: string[]
    evidence: ConversationEvidenceContext["evidence"]
  }): Promise<void>
}

export async function syncInboundEmail(input: {
  tenantId: string
  account: ChannelAccountRecord
  repository: SyncInboundEmailRepository
  transport: ImapTransport
  credentialKey?: string
  ai?: (input: Parameters<typeof classifyAndDraftInbound>[0]) => Promise<InboundAiResult | null>
  aiEnv: InboundAiEnv
  now: () => Date
}): Promise<EmailSyncSummary> {
  const summary: EmailSyncSummary = {
    accountId: input.account.id,
    imported: 0,
    duplicates: 0,
    failed: 0,
    drafted: 0,
  }
  let session: ImapMailboxSession | undefined
  try {
    const secret = decryptEmailSecret(input.account.encryptedSecret, input.credentialKey)
    session = await input.transport.connect(input.account, secret)
    const previous = await input.repository.getSyncState(input.account.id, "INBOX")
    const continuing = previous?.uidValidity === session.uidValidity
    const retryUids = new Set(continuing ? previous.retryUids : [])
    let highestUid = continuing ? previous.highestUid : "0"
    const request: ImapFetchRequest = continuing
      ? {
          uids: [...retryUids].sort(compareUid),
          ...(highestUid !== "0" ? { greaterThanUid: highestUid } : {}),
        }
      : {
          since: subtractDays(input.now(), 7),
          uids: [],
        }

    for await (const raw of session.fetch(request)) {
      highestUid = maxUid(highestUid, raw.uid)
      try {
        const message = await parseInboundEmail({ ...raw, uidValidity: session.uidValidity })
        if (await input.repository.hasMailboxMessage({
          channelAccountId: input.account.id,
          mailboxName: message.mailboxName,
          uidValidity: message.uidValidity,
          uid: message.uid,
          rfcMessageId: message.rfcMessageId,
        })) {
          summary.duplicates += 1
          retryUids.delete(raw.uid)
          continue
        }

        const conversation = await input.repository.findConversationForInbound(input.tenantId, message)
        const persisted = await input.repository.persistInboundMessage({
          tenantId: input.tenantId,
          channelAccountId: input.account.id,
          conversationId: conversation?.id,
          message,
        })
        if (!persisted.inserted) {
          summary.duplicates += 1
          retryUids.delete(raw.uid)
          continue
        }

        summary.imported += 1
        retryUids.delete(raw.uid)
        const evidence = await input.repository.loadEvidenceForSender(input.tenantId, message.fromAddress)
        const existingMessages = await input.repository.loadConversationMessages(persisted.conversationId)
        const thread = ensureCurrentMessage(existingMessages, message)
        const aiResult = await (input.ai ?? classifyAndDraftInbound)({
          subject: message.subject,
          messages: thread,
          evidence,
          env: input.aiEnv,
        })
        if (aiResult) {
          await input.repository.saveAiDraft({
            conversationId: persisted.conversationId,
            ...aiResult,
            evidence: evidence.evidence,
          })
          summary.drafted += 1
        }
      } catch {
        summary.failed += 1
        retryUids.add(raw.uid)
      }
    }

    await input.repository.saveSyncState({
      tenantId: input.tenantId,
      channelAccountId: input.account.id,
      mailboxName: "INBOX",
      uidValidity: session.uidValidity,
      highestUid,
      retryUids: [...retryUids].sort(compareUid),
      lastSuccessAt: input.now(),
      lastError: summary.failed ? "Inbound message import failed" : null,
    })
    return summary
  } catch (error) {
    logImapFailure(input.account, error)
    return {
      ...summary,
      failed: summary.failed + 1,
      error: safeImapError(error),
    }
  } finally {
    await session?.close().catch(() => undefined)
  }
}

function ensureCurrentMessage(
  messages: Array<{ direction: "incoming" | "outgoing"; text: string }>,
  current: ParsedInboundEmail,
) {
  if (messages.some((message) => message.direction === "incoming" && message.text === current.text)) return messages
  return [...messages, { direction: "incoming" as const, text: current.text }]
}

function subtractDays(value: Date, days: number): Date {
  return new Date(value.getTime() - days * 24 * 60 * 60 * 1000)
}

function compareUid(left: string, right: string): number {
  const leftValue = BigInt(left || "0")
  const rightValue = BigInt(right || "0")
  return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0
}

function maxUid(left: string, right: string): string {
  return compareUid(left, right) >= 0 ? left : right
}

function safeImapError(error: unknown): string {
  const code = error && typeof error === "object" ? String((error as Record<string, unknown>).code ?? "") : ""
  if (code === "AUTHENTICATIONFAILED" || code === "EAUTH") return "IMAP authentication failed"
  return "IMAP connection failed"
}

function logImapFailure(account: ChannelAccountRecord, error: unknown): void {
  const record = error && typeof error === "object" ? error as Record<string, unknown> : {}
  console.error("[email] IMAP synchronization failed", {
    accountId: account.id,
    provider: account.provider,
    host: account.imapHost,
    port: account.imapPort,
    name: typeof record.name === "string" ? record.name : null,
    code: typeof record.code === "string" ? record.code : null,
    responseStatus: typeof record.responseStatus === "string" ? record.responseStatus : null,
    authenticationFailed: record.authenticationFailed === true,
    responseTextCode: typeof record.responseTextCode === "string" ? record.responseTextCode : null,
    command: typeof record.command === "string" ? record.command : null,
    detail: diagnosticMessage(record, account),
  })
}

function diagnosticMessage(record: Record<string, unknown>, account: ChannelAccountRecord): string | null {
  if (typeof record.message !== "string") return null
  return record.message
    .replaceAll(account.email, "[mailbox]")
    .replaceAll(account.username, "[username]")
    .slice(0, 240)
}

export type { EmailSyncStateRecord }
