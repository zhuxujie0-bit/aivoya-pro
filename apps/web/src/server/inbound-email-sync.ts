import { classifyEmailError, decryptEmailSecret, type ChannelAccountRecord } from "./email-service"
import type { SalesEmailProcessingResult } from "./email/sales-email-processing"
import { parseInboundEmail, type RawInboundEmail } from "./inbound-email-message"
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
  accepted?: number
  uncertain?: number
  excluded?: number
  duplicate?: number
  imported?: number
  duplicates?: number
  drafted?: number
  failed: number
  error?: string
}

export type SyncInboundEmailRepository = Pick<
  InboundEmailRepository,
  "getSyncState" | "commitSyncProgress" | "markChannelAccountError"
>

export async function syncInboundEmail(input: {
  tenantId: string
  account: ChannelAccountRecord
  repository: SyncInboundEmailRepository
  transport: ImapTransport
  credentialKey?: string
  processEmail(input: {
    tenantId: string
    channelAccountId: string
    message: Awaited<ReturnType<typeof parseInboundEmail>>
  }): Promise<SalesEmailProcessingResult>
  now: () => Date
}): Promise<EmailSyncSummary> {
  const summary: EmailSyncSummary = {
    accountId: input.account.id,
    accepted: 0,
    uncertain: 0,
    excluded: 0,
    duplicate: 0,
    failed: 0,
  }
  let session: ImapMailboxSession | undefined
  try {
    const secret = decryptEmailSecret(input.account.encryptedSecret, input.credentialKey)
    session = await input.transport.connect(input.account, secret)
    const previous = await input.repository.getSyncState(input.tenantId, input.account.id, "INBOX")
    const continuing = previous?.uidValidity === session.uidValidity
    const initialRetryUids = new Set(continuing ? previous.retryUids : [])
    const successfulRetryUids = new Set<string>()
    const failedUids = new Set<string>()
    const fetchedUids = new Set<string>()
    let highestUid = continuing ? previous.highestUid : "0"
    // Always fetch by UID range (never SEARCH SINCE): some IMAP servers — e.g. Aliyun 企业邮箱
    // (imap.qiye.aliyun.com) — don't answer SEARCH SINCE reliably, which left highestUid stuck at
    // "0" and ingested nothing. greaterThanUid "0" triggers a bounded recent-window fetch in the
    // transport; a real watermark fetches strictly newer UIDs.
    const request: ImapFetchRequest = {
      uids: continuing ? [...initialRetryUids].sort(compareUid) : [],
      greaterThanUid: highestUid,
    }

    for await (const raw of session.fetch(request)) {
      fetchedUids.add(raw.uid)
      highestUid = maxUid(highestUid, raw.uid)
      try {
        const message = await parseInboundEmail({ ...raw, uidValidity: session.uidValidity })
        const result = await input.processEmail({
          tenantId: input.tenantId,
          channelAccountId: input.account.id,
          message,
        })
        incrementSummary(summary, result)
        if (initialRetryUids.has(raw.uid)) successfulRetryUids.add(raw.uid)
      } catch {
        summary.failed += 1
        failedUids.add(raw.uid)
      }
    }

    const checkpoint = await input.repository.commitSyncProgress({
      tenantId: input.tenantId,
      channelAccountId: input.account.id,
      mailboxName: "INBOX",
      observedState: previous,
      uidValidity: session.uidValidity,
      highestUid,
      successfulRetryUids: [...successfulRetryUids].sort(compareUid),
      unrecoverableRetryUids: (
        previous && previous.uidValidity !== session.uidValidity
          ? previous.retryUids
          : [...initialRetryUids].filter((uid) => !fetchedUids.has(uid))
      ).sort(compareUid),
      failedUids: [...failedUids].sort(compareUid),
      lastSuccessAt: input.now(),
      lastError: summary.failed ? "Inbound message processing failed" : null,
    })
    if (checkpoint.status === "stale") throw staleSyncCheckpoint()
    return summary
  } catch (error) {
    const errorCode = classifyEmailError(error)
    if (errorCode === "EMAIL_AUTHENTICATION_FAILED") {
      await input.repository.markChannelAccountError(input.tenantId, input.account.id, errorCode).catch(() => undefined)
    }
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

function incrementSummary(
  summary: EmailSyncSummary,
  result: SalesEmailProcessingResult,
): void {
  if (result.status === "accepted") summary.accepted = (summary.accepted ?? 0) + 1
  else if (result.status === "uncertain") summary.uncertain = (summary.uncertain ?? 0) + 1
  else if (result.status === "excluded") summary.excluded = (summary.excluded ?? 0) + 1
  else summary.duplicate = (summary.duplicate ?? 0) + 1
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
  const code = classifyEmailError(error)
  const rawCode = error && typeof error === "object" ? String((error as Record<string, unknown>).code ?? "") : ""
  if (code === "EMAIL_AUTHENTICATION_FAILED") return "IMAP authentication failed"
  if (code === "EMAIL_CONNECTION_TEMPORARILY_UNAVAILABLE") return "IMAP connection temporarily unavailable"
  if (rawCode === "STALE_SYNC_CHECKPOINT") return "Inbound email sync checkpoint became stale"
  return "IMAP connection failed"
}

function staleSyncCheckpoint(): Error {
  return Object.assign(new Error("Inbound email sync checkpoint became stale"), {
    code: "STALE_SYNC_CHECKPOINT",
  })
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
    // Never log provider response text: it may contain mailbox or credential data.
    // 但传输层的失败（连不上、TLS 不通、DNS 解析不了）不是服务器的应答，
    // 它里面没有邮箱内容也没有凭据——只记 name 的话，一个 `TypeError` 就完全无从下手，
    // 而这正是真机上「回信一直进不来」卡住的那个错。所以只在**没有任何应答字段**时
    // 才带上消息与底层 syscall 码。
    ...(hasProviderResponse(record) ? {} : {
      transportMessage: typeof record.message === "string" ? record.message : null,
      causeCode: causeCodeOf(record.cause),
    }),
  })
}

/** 有任何一个应答字段，就说明这是服务器回的话，消息不能进日志。 */
function hasProviderResponse(record: Record<string, unknown>): boolean {
  return typeof record.responseStatus === "string"
    || typeof record.responseTextCode === "string"
    || typeof record.command === "string"
    || typeof record.response === "string"
    || record.authenticationFailed === true
}

/** Node 的 socket / TLS 错误把真正的原因放在 cause.code：ECONNREFUSED、ETIMEDOUT、CERT_HAS_EXPIRED… */
function causeCodeOf(cause: unknown): string | null {
  if (!cause || typeof cause !== "object") return null
  const code = (cause as Record<string, unknown>).code
  return typeof code === "string" ? code : null
}

export type { EmailSyncStateRecord }
