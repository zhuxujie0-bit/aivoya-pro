import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"

import nodemailer from "nodemailer"
import type SMTPTransport from "nodemailer/lib/smtp-transport"

import {
  attachmentErrorMessage,
  sanitizeAttachmentName,
  validateAttachmentSelection,
  type AttachmentValidationError,
} from "../lib/email/attachment-rules"
import { isValidEmailAddress } from "../lib/email/email-address"
import { ConversationService, type ConversationReplyRepository } from "./conversation-service"
import {
  ConversationTransportRegistry,
  EmailConversationTransport,
  WhatsAppConversationTransport,
  type ConversationReplyAttachment,
  type WhatsAppConversationReplyRepository,
} from "./conversation-transport"
import {
  buildEmailPreview,
  classifyEmailError,
  decryptEmailSecret,
  EMAIL_PROVIDER_PRESETS,
  emailErrorMessage,
  emailCampaignReadiness,
  EmailConfigurationError,
  encryptEmailSecret,
  htmlFromPlainText,
  normalizeEmailConnectionInput,
  publicChannelAccount,
  resolveEmailCredentialKey,
  todayKey,
  validateEmailServerEndpoint,
  type ChannelAccountRecord,
  type EmailErrorCode,
  type EmailHostResolver,
  type EmailRecipient,
} from "./email-service"
import type { RequestActor } from "./request-actor"
import { reserveCredit, QuotaExceededError, type QuotaReservation } from "./quota-gate"
import { getTenantEmailSignature } from "./brand-signature"
import { stagedConversationReply } from "./conversation-reply-multipart"
import { WhatsAppSendConflictError } from "./whatsapp-prisma-repository"
import { campaignRequestHash, createInMemoryCampaignQueueRepository, type CampaignQueueRepository, type CampaignQueueItem } from "./campaign-email-queue"

export interface EmailServerEnv {
  EMAIL_CREDENTIAL_KEY?: string
  NODE_ENV?: string
  APP_ENV?: string
}

export interface EmailServerContext {
  env: EmailServerEnv
  now: () => Date
  repository: EmailRepository
  transportFactory: EmailTransportFactory
  conversationService?: ConversationService
  campaignQueue: CampaignQueueRepository
}

export interface EmailTransporter {
  verify(): Promise<unknown>
  sendMail(message: EmailSendMailInput): Promise<{ messageId?: string } | unknown>
}

export interface EmailSendMailInput {
  from: string
  to: string | string[]
  subject: string
  text: string
  html: string
  messageId?: string
  attachments?: EmailSendMailAttachment[]
}

export type EmailSendMailAttachment =
  | { filename: string; contentType: string; content: Buffer; path?: never }
  | { filename: string; contentType: string; path: string; content?: never }

export type EmailTransportFactory = (connection: ChannelAccountRecord, keyMaterial?: string) => EmailTransporter

export interface EmailRepository {
  campaignQueue?: CampaignQueueRepository
  /** ownerUserId scopes to a single member's accounts (non-admins); undefined returns all (admins). */
  listChannelAccounts(tenantId: string, ownerUserId?: string | null): Promise<ChannelAccountRecord[]>
  findChannelAccount(tenantId: string, email: string): Promise<ChannelAccountRecord | null>
  upsertChannelAccount(tenantId: string, input: UpsertChannelAccountInput): Promise<ChannelAccountRecord>
  getConnectedChannelAccount(tenantId: string, requestedId: string | undefined): Promise<ChannelAccountRecord | null>
  updateChannelAccountTested(tenantId: string, accountId: string, testedAt: Date): Promise<void>
  markChannelAccountError(tenantId: string, accountId: string, errorCode: EmailErrorCode): Promise<void>
  incrementSentToday(tenantId: string, accountId: string, sentAt: Date, count: number): Promise<void>
  isSuppressed(tenantId: string, email: string): Promise<boolean>
  isDuplicateSend(tenantId: string, idempotencyKey: string): Promise<boolean>
  getSendIdempotencyState(tenantId: string, idempotencyKey: string): Promise<EmailSendIdempotencyRecord | null>
  reserveSendIdempotency(
    tenantId: string,
    idempotencyKey: string,
    requestHash: string,
    reservedAt: Date,
  ): Promise<{ reserved: boolean; record: EmailSendIdempotencyRecord }>
  saveSendIdempotency(
    tenantId: string,
    idempotencyKey: string,
    state?: EmailSendIdempotencyState,
    updatedAt?: Date,
  ): Promise<void>
  markSendIdempotencyManualReview(
    tenantId: string,
    idempotencyKey: string,
    requestHash: string | null,
    updatedAt: Date,
  ): Promise<boolean>
  recordSendAttempt(input: RecordSendAttemptInput): Promise<void>
  recordOutboundMessage(input: RecordOutboundMessageInput): Promise<void>
  listMessages(tenantId: string): Promise<RecordOutboundMessageInput[]>
}

export type EmailSendIdempotencyState = "pending" | "provider-accepted" | "manual-review" | "failed" | "completed"

export interface EmailSendIdempotencyRecord {
  state: EmailSendIdempotencyState
  requestHash: string | null
  updatedAt: Date
}

export interface UpsertChannelAccountInput {
  /** The member connecting the account; stamped on create so admins can attribute it. */
  ownerUserId?: string | null
  provider: string
  email: string
  displayName: string
  authMode: string
  smtpHost: string
  smtpPort: number
  imapHost: string
  imapPort: number | null
  security: string
  username: string
  encryptedSecret: string
  dailyLimit: number
  minDelayMinutes: number
  replySyncEnabled: boolean
  lastTestAt: Date
  status?: string
  lastError?: EmailErrorCode | null
}

export interface RecordSendAttemptInput {
  sendJobId?: string
  tenantId: string
  campaignId: string
  leadId: string
  channelAccountId: string
  providerMessageId: string
  status: "sent" | "failed" | "bounced"
  error?: string
  attemptedAt: Date
}

export interface RecordOutboundMessageInput {
  tenantId: string
  conversationId?: string
  campaignId?: string
  leadId?: string
  channelAccountId: string
  externalThreadId: string
  customerName: string
  customerCompany: string
  customerHandle: string
  subject: string
  originalText: string
  providerMessageId: string
  sentAt: Date
  attachments?: Array<{ fileName: string; mimeType: string; size: number }>
}

interface SendRequestBody {
  channelAccountId?: string
  campaignName?: string
  subject?: string
  body?: string
  recipients?: EmailRecipient[]
}

/**
 * Payload embedded in an open-tracking pixel URL. Keys are kept short to keep the
 * base64url token compact. Decoded by src/server/tracking-api.ts.
 */
export interface EmailOpenTrackingPayload {
  t: string // tenantId
  c: string // campaignId
  l: string // leadId
  m: string // providerMessageId (the deterministic outbound Message-Id)
}

/** base64url(JSON) of the open-tracking payload. Reversible, no server-side lookup. */
export function encodeEmailOpenToken(payload: EmailOpenTrackingPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
}

/** Decode an open-tracking token. Returns null on any malformed/incomplete token. */
export function decodeEmailOpenToken(token: string): EmailOpenTrackingPayload | null {
  try {
    const parsed = JSON.parse(Buffer.from(token, "base64url").toString("utf8")) as unknown
    if (!parsed || typeof parsed !== "object") return null
    const record = parsed as Record<string, unknown>
    const t = typeof record.t === "string" ? record.t : ""
    const c = typeof record.c === "string" ? record.c : ""
    const l = typeof record.l === "string" ? record.l : ""
    const m = typeof record.m === "string" ? record.m : ""
    if (!t || !c || !l) return null
    return { t, c, l, m }
  } catch {
    return null
  }
}

/**
 * Append a 1x1 open-tracking pixel to composed HTML. The pixel points at
 * {origin}/api/v1/track/open/{token}. Only real campaigns are tracked, so
 * conversation-reply sends (campaignId "conversation-*") are skipped.
 */
export function injectOpenTrackingPixel(
  html: string,
  input: { origin: string; tenantId: string; campaignId: string; leadId: string; providerMessageId: string },
): string {
  if (!input.origin || !input.campaignId || !input.leadId) return html
  if (input.campaignId.startsWith("conversation-")) return html
  const token = encodeEmailOpenToken({
    t: input.tenantId,
    c: input.campaignId,
    l: input.leadId,
    m: input.providerMessageId,
  })
  const src = `${input.origin.replace(/\/$/, "")}/api/v1/track/open/${token}`
  return `${html}<img src="${src}" width="1" height="1" alt="" style="display:none" />`
}

export function isEmailApiPath(pathname: string): boolean {
  if (pathname === "/api/v1/channel-accounts" || pathname.startsWith("/api/v1/channel-accounts/")) return true
  if (/^\/api\/v1\/campaigns\/[^/]+\/send-now$/.test(pathname)) return true
  if (/^\/api\/v1\/conversations\/[^/]+\/reply$/.test(pathname)) return true
  return false
}

export function createEmailServerContext(input: {
  env?: EmailServerEnv
  now?: () => Date
  repository?: EmailRepository
  transportFactory?: EmailTransportFactory
  conversationRepository?: ConversationReplyRepository
  whatsappRepository?: WhatsAppConversationReplyRepository
} = {}): EmailServerContext {
  const env = input.env ?? {}
  if (env.NODE_ENV === "production" || env.APP_ENV === "production") {
    resolveEmailCredentialKey(env.EMAIL_CREDENTIAL_KEY, env)
  }
  const repository = input.repository ?? createInMemoryEmailRepository()
  if ((env.NODE_ENV === "production" || env.APP_ENV === "production") && !repository.campaignQueue) throw new Error("Production email requires a durable campaign queue repository")
  const context: EmailServerContext = {
    env,
    now: input.now ?? (() => new Date()),
    repository,
    campaignQueue: repository.campaignQueue ?? createInMemoryCampaignQueueRepository({ account: (tenantId, id) => repository.getConnectedChannelAccount(tenantId, id), suppressed: (tenantId, email) => repository.isSuppressed(tenantId, email) }),
    transportFactory: input.transportFactory ?? createNodemailerTransport,
  }
  if (input.conversationRepository) {
    const transports = [
      new EmailConversationTransport(async ({ actor, conversation, request }) => {
        const result = await executeSend({
          tenantId: actor.tenantId,
          actorId: actor.userId,
          campaignId: `conversation-${conversation.id}`,
          conversationId: conversation.id,
          subject: request.subject || "Re:",
          body: request.body,
          recipients: request.recipients,
          attachments: request.attachments,
          channelAccountId: conversation.channelAccountId ?? undefined,
          idempotencyKey: request.idempotencyKey,
          context,
        })
        return result.ok
          ? { status: "sent", channel: "email", summary: result.summary }
          : result.kind === "manual-review"
            ? { status: "manual-review", channel: "email", message: result.message }
            : result.kind === "processing"
              ? { status: "processing", channel: "email", message: result.message }
            : result.kind === "failed"
              ? { status: "failed", channel: "email", message: result.message }
              : { status: "invalid", message: result.message }
      }),
      ...(input.whatsappRepository
        ? [new WhatsAppConversationTransport(input.whatsappRepository, context.now)]
        : []),
    ]
    context.conversationService = new ConversationService(
      input.conversationRepository,
      new ConversationTransportRegistry(transports),
    )
  }
  return context
}

export async function handleEmailApiRequest(
  request: Request,
  context: EmailServerContext,
  actor: RequestActor,
): Promise<Response> {
  const url = new URL(request.url)
  const pathname = url.pathname

  if (!isEmailApiPath(pathname)) return json({ ok: false, error: { message: "接口不存在" } }, 404)

  const tenantId = actor.tenantId

  if (pathname === "/api/v1/channel-accounts/providers" && request.method === "GET") {
    return json({ ok: true, providers: EMAIL_PROVIDER_PRESETS })
  }

  if (pathname === "/api/v1/channel-accounts" && request.method === "GET") {
    // Admins see the whole tenant's roster; members see only the accounts they own.
    const ownerScope = actor.role === "admin" ? undefined : actor.userId
    const accounts = await context.repository.listChannelAccounts(tenantId, ownerScope)
    return json({ ok: true, connections: accounts.map(publicChannelAccount) })
  }

  if (pathname === "/api/v1/channel-accounts/test" && request.method === "POST") {
    return handleTestConnection(request, context, tenantId)
  }

  if (pathname === "/api/v1/channel-accounts" && request.method === "POST") {
    return handleSaveConnection(request, context, tenantId, actor.userId)
  }

  const sendMatch = pathname.match(/^\/api\/v1\/campaigns\/([^/]+)\/send-now$/)
  if (sendMatch && request.method === "POST") {
    return handleCampaignSend(decodeURIComponent(sendMatch[1]!), request, context, tenantId, actor.userId)
  }

  const replyMatch = pathname.match(/^\/api\/v1\/conversations\/([^/]+)\/reply$/)
  if (replyMatch && request.method === "POST") {
    return handleConversationReply(decodeURIComponent(replyMatch[1]!), request, context, actor)
  }

  return json({ ok: false, error: { message: "请求方法不支持" } }, 405)
}

export function createInMemoryEmailRepository(): EmailRepository {
  const accounts = new Map<string, ChannelAccountRecord>()
  const sendKeys = new Map<string, EmailSendIdempotencyRecord>()
  const messages: RecordOutboundMessageInput[] = []
  const attempts: RecordSendAttemptInput[] = []

  return {
    async listChannelAccounts(tenantId, ownerUserId) {
      return [...accounts.values()].filter((account) =>
        account.tenantId === tenantId
        && account.provider !== "linkedin"
        && (ownerUserId == null || account.ownerUserId === ownerUserId))
    },
    async findChannelAccount(tenantId, email) {
      return [...accounts.values()].find((account) => account.tenantId === tenantId && account.email === email && account.provider !== "linkedin") ?? null
    },
    async upsertChannelAccount(tenantId, input) {
      const existing = [...accounts.values()].find((account) => account.tenantId === tenantId && account.email === input.email)
      const now = new Date(input.lastTestAt)
      const record: ChannelAccountRecord = {
        id: existing?.id ?? `account-${accounts.size + 1}`,
        tenantId,
        ownerUserId: input.ownerUserId ?? existing?.ownerUserId ?? null,
        provider: input.provider,
        email: input.email,
        displayName: input.displayName,
        status: input.status ?? "connected",
        authMode: input.authMode,
        smtpHost: input.smtpHost,
        smtpPort: input.smtpPort,
        imapHost: input.imapHost,
        imapPort: input.imapPort,
        security: input.security,
        username: input.username,
        encryptedSecret: input.encryptedSecret,
        dailyLimit: input.dailyLimit,
        minDelayMinutes: input.minDelayMinutes,
        replySyncEnabled: input.replySyncEnabled,
        sentToday: existing?.sentToday ?? 0,
        sentTodayDate: existing?.sentTodayDate ?? "",
        lastSentAt: existing?.lastSentAt ?? null,
        timezone: "Asia/Shanghai",
        lastError: input.lastError ?? null,
        lastTestAt: input.lastTestAt,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      }
      accounts.set(record.id, record)
      return record
    },
    async getConnectedChannelAccount(tenantId, requestedId) {
      const connected = [...accounts.values()].filter((account) =>
        account.tenantId === tenantId && account.provider !== "linkedin" && (account.status === "connected" || account.status === "warming"))
      return requestedId ? connected.find((account) => account.id === requestedId) ?? null : connected[0] ?? null
    },
    async updateChannelAccountTested(tenantId, accountId, testedAt) {
      const record = accounts.get(accountId)
      if (record && record.tenantId === tenantId) accounts.set(accountId, { ...record, status: "connected", lastError: null, lastTestAt: testedAt, updatedAt: testedAt })
    },
    async markChannelAccountError(tenantId, accountId, errorCode) {
      const record = accounts.get(accountId)
      if (record && record.tenantId === tenantId) accounts.set(accountId, { ...record, status: "error", lastError: errorCode, updatedAt: new Date() })
    },
    async incrementSentToday(tenantId, accountId, sentAt, count) {
      const record = accounts.get(accountId)
      if (!record || record.tenantId !== tenantId) return
      const day = todayKey(sentAt, record.timezone)
      accounts.set(accountId, {
        ...record,
        sentTodayDate: day,
        sentToday: record.sentTodayDate === day ? record.sentToday + count : count,
        lastSentAt: sentAt,
        updatedAt: sentAt,
      })
    },
    async isSuppressed() {
      return false
    },
    async isDuplicateSend(tenantId, idempotencyKey) {
      return sendKeys.has(`${tenantId}:${idempotencyKey}`)
    },
    async getSendIdempotencyState(tenantId, idempotencyKey) {
      const record = sendKeys.get(`${tenantId}:${idempotencyKey}`)
      return record ? copyEmailSendRecord(record) : null
    },
    async reserveSendIdempotency(tenantId, idempotencyKey, requestHash, reservedAt) {
      const key = `${tenantId}:${idempotencyKey}`
      const existing = sendKeys.get(key)
      if (existing) return { reserved: false, record: copyEmailSendRecord(existing) }
      const record = { state: "pending" as const, requestHash, updatedAt: new Date(reservedAt) }
      sendKeys.set(key, record)
      return { reserved: true, record: copyEmailSendRecord(record) }
    },
    async saveSendIdempotency(tenantId, idempotencyKey, state = "completed", updatedAt = new Date()) {
      const key = `${tenantId}:${idempotencyKey}`
      const existing = sendKeys.get(key)
      sendKeys.set(key, {
        state,
        requestHash: existing?.requestHash ?? null,
        updatedAt: new Date(updatedAt),
      })
    },
    async markSendIdempotencyManualReview(tenantId, idempotencyKey, requestHash, updatedAt) {
      const key = `${tenantId}:${idempotencyKey}`
      const existing = sendKeys.get(key)
      if (!existing || existing.state !== "pending" || existing.requestHash !== requestHash) return false
      sendKeys.set(key, {
        state: "manual-review",
        requestHash: existing.requestHash,
        updatedAt: new Date(updatedAt),
      })
      return true
    },
    async recordSendAttempt(input) {
      attempts.push(input)
    },
    async recordOutboundMessage(input) {
      messages.push(input)
    },
    async listMessages(tenantId) {
      return messages.filter((message) => message.tenantId === tenantId)
    },
  }
}

function copyEmailSendRecord(record: EmailSendIdempotencyRecord): EmailSendIdempotencyRecord {
  return { ...record, updatedAt: new Date(record.updatedAt) }
}

export function createNodemailerTransport(
  connection: ChannelAccountRecord,
  keyMaterial?: string,
  resolver?: EmailHostResolver,
): EmailTransporter {
  let transporterPromise: Promise<ReturnType<typeof nodemailer.createTransport>> | undefined
  const transporter = async () => {
    transporterPromise ??= (async () => {
      const port = connection.smtpPort ?? 465
      const endpoint = await validateEmailServerEndpoint(connection.smtpHost ?? "", port, "smtp", resolver)
      return nodemailer.createTransport({
        host: endpoint.host,
        port,
        secure: port === 465,
        requireTLS: port !== 465,
        ...(endpoint.servername ? { tls: { servername: endpoint.servername } } : {}),
        auth: {
          user: connection.username || connection.email,
          pass: decryptEmailSecret(connection.encryptedSecret, keyMaterial),
        },
        connectionTimeout: 12_000,
        greetingTimeout: 12_000,
        socketTimeout: 20_000,
      } satisfies SMTPTransport.Options)
    })()
    return transporterPromise
  }
  return {
    verify: async () => (await transporter()).verify(),
    sendMail: async (message) => (await transporter()).sendMail(message),
  }
}

async function handleTestConnection(request: Request, context: EmailServerContext, tenantId: string): Promise<Response> {
  const parsed = await parseJsonBody(request)
  if (!parsed.ok) return parsed.response
  let input: ReturnType<typeof normalizeEmailConnectionInput> | undefined
  try {
    input = normalizeEmailConnectionInput(parsed.body)
    const encryptedSecret = encryptEmailSecret(input.authSecret, context.env.EMAIL_CREDENTIAL_KEY)
    const draft = draftAccount(input, encryptedSecret, context.now(), tenantId)
    await context.transportFactory(draft, context.env.EMAIL_CREDENTIAL_KEY).verify()
    return json({ ok: true })
  } catch (error) {
    const errorCode = classifyEmailError(error)
    if (input && errorCode === "EMAIL_AUTHENTICATION_FAILED") {
      const existing = await context.repository.findChannelAccount(tenantId, input.email).catch(() => null)
      if (existing) await context.repository.markChannelAccountError(tenantId, existing.id, errorCode).catch(() => undefined)
    }
    console.warn("[email] SMTP connection test failed", safeEmailErrorMetadata(error))
    return emailApiError(error, "smtp")
  }
}

async function handleSaveConnection(request: Request, context: EmailServerContext, tenantId: string, ownerUserId: string): Promise<Response> {
  const parsed = await parseJsonBody(request)
  if (!parsed.ok) return parsed.response
  let input: ReturnType<typeof normalizeEmailConnectionInput> | undefined
  let encryptedSecret: string | undefined
  try {
    input = normalizeEmailConnectionInput(parsed.body)
    encryptedSecret = encryptEmailSecret(input.authSecret, context.env.EMAIL_CREDENTIAL_KEY)
    const draft = draftAccount(input, encryptedSecret, context.now(), tenantId)
    await context.transportFactory(draft, context.env.EMAIL_CREDENTIAL_KEY).verify()
    const connection = await context.repository.upsertChannelAccount(tenantId, {
      ownerUserId,
      provider: input.providerId,
      email: input.email,
      displayName: input.email,
      authMode: input.authMode,
      smtpHost: input.smtpHost,
      smtpPort: input.smtpPort,
      imapHost: input.imapHost,
      imapPort: input.imapPort,
      security: input.security,
      username: input.username,
      encryptedSecret,
      dailyLimit: input.dailyLimit,
      minDelayMinutes: input.minDelayMinutes,
      replySyncEnabled: input.replySyncEnabled,
      lastTestAt: context.now(),
    })
    return json({ ok: true, connection: publicChannelAccount(connection) }, 201)
  } catch (error) {
    const errorCode = classifyEmailError(error)
    if (input && encryptedSecret && errorCode === "EMAIL_AUTHENTICATION_FAILED") {
      const existing = await context.repository.findChannelAccount(tenantId, input.email).catch(() => null)
      if (existing) {
        await context.repository.markChannelAccountError(tenantId, existing.id, errorCode).catch(() => undefined)
      } else {
        await context.repository.upsertChannelAccount(tenantId, {
          ownerUserId,
          provider: input.providerId,
          email: input.email,
          displayName: input.email,
          authMode: input.authMode,
          smtpHost: input.smtpHost,
          smtpPort: input.smtpPort,
          imapHost: input.imapHost,
          imapPort: input.imapPort,
          security: input.security,
          username: input.username,
          encryptedSecret,
          dailyLimit: input.dailyLimit,
          minDelayMinutes: input.minDelayMinutes,
          replySyncEnabled: input.replySyncEnabled,
          lastTestAt: context.now(),
          status: "error",
          lastError: errorCode,
        }).catch(() => undefined)
      }
    }
    console.warn("[email] SMTP account save failed", safeEmailErrorMetadata(error))
    return emailApiError(error, "smtp")
  }
}

async function handleCampaignSend(campaignId: string, request: Request, context: EmailServerContext, tenantId: string, actorId: string): Promise<Response> {
  const parsed = await parseJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = normalizeSendRequest(parsed.body)
  if (body.recipients.length === 0) return sendResponse({ ok: false, kind: "invalid", message: "请先选择至少一位收件人。" })
  const legacyBatchKey = request.headers.get("Idempotency-Key") ?? `campaign:${campaignId}:${body.recipients.map(recipient => recipient.email).join(",")}`
  const legacyBatch = await context.repository.getSendIdempotencyState(tenantId, legacyBatchKey)
  if (legacyBatch) return sendResponse(await reconcileEmailSendReplay({ tenantId, idempotencyKey: legacyBatchKey,
    requestHash: await emailSendRequestHash({ campaignId, subject: body.subject, body: body.body, recipients: body.recipients, channelAccountId: body.channelAccountId }),
    record: legacyBatch, now: context.now(), repository: context.repository,
  }))
  const summary = { sent: 0, skipped: 0, failed: 0, queued: 0, duplicate: false }
  let nextAttemptAt: string | undefined
  for (const recipient of body.recipients) {
    const result = await sendCampaignEmail(context, {
    tenantId,
    actorId,
    campaignId,
    subject: body.subject,
    body: body.body,
    recipient,
    channelAccountId: body.channelAccountId,
    idempotencyKey: `${request.headers.get("Idempotency-Key") ?? `campaign:${campaignId}`}:${recipient.email.toLowerCase()}`,
    origin: new URL(request.url).origin,
    })
    if (!result.ok) { if (!summary.sent && !summary.queued) return sendResponse({ ok: false, kind: result.kind ?? "failed", message: result.reason, code: result.code }); summary.failed++; continue }
    summary.sent += result.sent; summary.skipped += result.skipped; summary.failed += result.failed
    summary.duplicate ||= result.duplicate
    if (result.status === "queued") { summary.queued++; nextAttemptAt = result.nextAttemptAt }
  }
  return json({ ok: true, status: summary.queued ? "queued" : "sent", summary, ...(nextAttemptAt ? { nextAttemptAt } : {}) }, summary.queued ? 202 : 200)
}

export interface CampaignReviewSendInput {
  deliveryKind?: "initial" | "step"
  sendJobId?: string
  reviewMessageId?: string
  tenantId: string
  /**
   * Actor charged for the send in the quota gate (used for canonical RLS
   * audit stamping, not authorization). Optional because the campaign approve
   * flow and the background follow-up worker reach this path without an
   * interactive request actor; when omitted, a synthetic system actor id is
   * used (never the tenant id — that would misattribute usage).
   */
  actorId?: string
  campaignId: string
  recipient: EmailRecipient
  subject: string
  body: string
  origin?: string
  channelAccountId?: string
  /**
   * Overrides the send idempotency key. The review approve path omits it and
   * gets the default one-per-lead key; the follow-up worker passes a per-step
   * key so each sequence step sends once without colliding with sibling steps
   * to the same lead.
   */
  idempotencyKey?: string
}

export type CampaignReviewSendResult =
  | { ok: true; sent: number; skipped: number; failed: number; duplicate: boolean; status?: "sent" | "queued"; nextAttemptAt?: string; queueOwned?: boolean }
  | { ok: false; reason: string; kind?: "invalid" | "failed" | "manual-review"; status?: "manual-review"; code?: EmailErrorCode; queueOwned?: boolean }

/**
 * Sends a single approved campaign review email through the SAME transport +
 * idempotency + logging path that `handleCampaignSend` uses (`executeSend`), so
 * no SMTP is re-implemented. Returns a normalized result the campaign approve
 * handler can turn into its JSON response. A missing/invalid recipient email or
 * a missing connected channel account surfaces as `{ ok: false, reason }`
 * rather than throwing, so approve never crashes on a non-sendable lead.
 *
 * Note: conversationId is intentionally NOT forwarded. The review's Conversation
 * has no channelAccountId, but recordOutboundMessage requires a conversation to
 * match the sending account; letting it upsert a fresh email conversation by
 * thread key (campaignId:email) keeps the send record + reply threading correct.
 */
export async function sendCampaignEmail(
  context: EmailServerContext,
  input: CampaignReviewSendInput,
): Promise<CampaignReviewSendResult> {
  const deliveryKey = input.deliveryKind === "step" ? input.idempotencyKey ?? `campaign-step:${input.sendJobId}` : `campaign-first:${input.campaignId}:${input.recipient.email.toLowerCase()}`
  const existing = await context.campaignQueue.findByKey(input.tenantId, deliveryKey)
  if (existing && input.deliveryKind === "step") {
    // The queue owns the approved recipient/content and outcome after admission.
    // Scheduler re-reads may reflect later edits or a disconnected mailbox.
    try { return { ...await dispatchCampaignQueueItem(context, existing), queueOwned: true } }
    catch { return { ok: false, queueOwned: true, status: "manual-review", kind: "manual-review", reason: "发送任务已排队，请稍后检查其发送状态。" } }
  }
  if (!isValidEmailAddress(input.recipient.email) || !input.subject.trim() || !input.body.trim()) return { ok: false, reason: "请检查收件人和邮件内容。" }
  // Preserve replay protection for delivery journals created before the queue rollout.
  const legacyKeys = [input.idempotencyKey, `campaign-review:${input.campaignId}:${input.recipient.email}`].filter((key): key is string => Boolean(key))
  if (input.deliveryKind !== "step") for (const key of legacyKeys) {
    const legacy = await context.repository.getSendIdempotencyState(input.tenantId, key)
    if (legacy?.state === "completed") return { ok: true, status: "sent", sent: 0, skipped: 0, failed: 0, duplicate: true }
    if (legacy && legacy.state !== "failed") return { ok: false, kind: "manual-review", status: "manual-review", reason: "发送结果待人工核对，请勿重复发送。" }
  }
  const account = await context.repository.getConnectedChannelAccount(input.tenantId, input.channelAccountId)
  if (!account) return { ok: false, reason: emailErrorMessage("EMAIL_ACCOUNT_NOT_CONNECTED"), code: "EMAIL_ACCOUNT_NOT_CONNECTED" }
  const signature = await getTenantEmailSignature(input.tenantId, input.actorId ?? "system:campaign-send")
  const preview = buildEmailPreview({ subject: input.subject, body: signature ? `${input.body.trimEnd()}\n\n${signature}` : input.body, recipient: input.recipient })
  try {
    const item = await context.campaignQueue.enqueue({ version: 1, tenantId: input.tenantId, campaignId: input.campaignId,
      actorId: input.actorId ?? "system:campaign-send", channelAccountId: account.id, recipient: input.recipient,
      subject: preview.subject, body: preview.text, origin: input.origin,
      idempotencyKey: deliveryKey,
      reviewMessageId: input.reviewMessageId,
      sendJobId: input.sendJobId,
      requestHash: campaignRequestHash({ campaignId: input.campaignId, recipient: input.recipient, subject: input.subject, body: input.body, channelAccountId: input.channelAccountId }),
    }, context.now())
    return { ...await dispatchCampaignQueueItem(context, item), queueOwned: true }
  } catch { return { ok: false, reason: "该发送请求与已审批内容冲突，或发送队列暂不可用。" } }
}

export async function dispatchCampaignQueueItem(context: EmailServerContext, item: CampaignQueueItem): Promise<CampaignReviewSendResult> {
  const claim = await context.campaignQueue.claim(item, context.now)
  if (claim.status === "queued") return { ok: true, status: "queued", nextAttemptAt: claim.nextAttemptAt.toISOString(), sent: 0, skipped: 0, failed: 0, duplicate: false }
  if (claim.status === "sent") return { ok: true, status: "sent", sent: 0, skipped: 0, failed: 0, duplicate: true }
  if (claim.status === "cancelled") return { ok: false, reason: "活动已结束或收件人已停止接收邮件。" }
  if (claim.status === "held") return { ok: false, kind: "manual-review", status: "manual-review", reason: "发送结果待人工核对，请勿重复发送。" }
  const input = claim.item.payload
  let result: SendExecutionResult
  try {
  result = await executeSend({
    tenantId: input.tenantId,
    // The approve/worker paths have no interactive actor. Attribute the charge
    // to the supplied actor when present, else a stable system actor id — never
    // the tenant id, which would conflate tenant and actor in the audit trail.
    actorId: input.actorId ?? "system:campaign-send",
    campaignId: input.campaignId,
    subject: input.subject,
    body: input.body,
    recipients: [input.recipient],
    channelAccountId: input.channelAccountId,
    idempotencyKey: (claim.item.attempts ?? 1) > 1 ? `${input.idempotencyKey}:attempt:${claim.item.attempts}` : input.idempotencyKey,
    sendJobId: input.sendJobId,
    precomposed: true,
    origin: input.origin,
    context,
  })
  } catch { await context.campaignQueue.finish(item, "held", context.now()); return { ok: false, kind: "manual-review", status: "manual-review", reason: "发送结果待人工核对，请勿重复发送。" } }
  if (!result.ok && (result.kind === "quota-exceeded" || ("safeToRetry" in result && result.safeToRetry)) && (claim.item.attempts ?? 1) < 5) {
    const nextAttemptAt = new Date(context.now().getTime() + 5 * 60_000 * (claim.item.attempts ?? 1))
    await context.campaignQueue.retry(claim.item, nextAttemptAt, context.now())
    return { ok: true, status: "queued", nextAttemptAt: nextAttemptAt.toISOString(), sent: 0, skipped: 0, failed: 0, duplicate: false }
  }
  const definiteNonDelivery = !result.ok && ["failed", "invalid", "suppressed", "quota-exceeded"].includes(result.kind)
  await context.campaignQueue.finish(item, result.ok && (result.summary.sent > 0 || result.summary.duplicate) ? "done" : definiteNonDelivery ? "cancelled" : "held", context.now(), !result.ok && (result.kind === "suppressed" || result.kind === "quota-exceeded") ? result.kind : undefined)
  if (result.ok) {
    return {
      ok: true,
      status: "sent",
      sent: result.summary.sent,
      skipped: result.summary.skipped,
      failed: result.summary.failed,
      duplicate: result.summary.duplicate,
    }
  }
  return { ok: false, reason: result.message, kind: result.kind === "invalid" || result.kind === "suppressed" ? "invalid" : result.kind === "manual-review" ? "manual-review" : "failed", ...(result.kind === "manual-review" ? { status: "manual-review" as const } : {}), ...("code" in result ? { code: result.code } : {}) }
}

async function handleConversationReply(
  conversationId: string,
  request: Request,
  context: EmailServerContext,
  actor: RequestActor,
): Promise<Response> {
  const parsed = await parseConversationReplyBody(request)
  if (!parsed.ok) return parsed.response
  const body = normalizeSendRequest(parsed.body)
  if (!context.conversationService) {
    return json({ ok: false, error: { message: "未找到该会话。" } }, 404)
  }
  const idempotencyKey = request.headers.get("Idempotency-Key")
    ?? `reply:${conversationId}:${stableHash(
      `${body.subject}\u0000${body.body}\u0000${parsed.attachments.map((item) => `${item.filename}:${conversationReplyAttachmentSize(item)}`).join(",")}`,
    )}`
  let result
  try {
    result = await context.conversationService.reply(actor, conversationId, {
      subject: body.subject || "Re:",
      body: body.body,
      recipients: body.recipients,
      attachments: parsed.attachments,
      idempotencyKey,
    })
  } catch (error) {
    if (error instanceof WhatsAppSendConflictError) {
      return json({ ok: false, error: { message: "该回复请求与已存在的发送记录冲突。" } }, 409)
    }
    return json({ ok: false, error: { message: "会话回复暂时不可用，请稍后重试。" } }, 503)
  }
  if (result.status === "sent") {
    return json({ ok: true, channel: "email", status: "sent", summary: result.summary })
  }
  if (result.status === "processing" && result.channel === "email") {
    return json({
      ok: true,
      channel: "email",
      status: "processing",
      message: result.message,
    }, 202)
  }
  if (result.status === "queued" || result.status === "processing") {
    return json({
      ok: true,
      channel: "whatsapp",
      status: result.status,
      receipt: result.receipt,
    }, 202)
  }
  if (result.status === "completed") {
    return json({ ok: true, channel: "whatsapp", status: "completed", receipt: result.receipt })
  }
  if (result.status === "manual-review" && result.channel === "email") {
    return json({
      ok: false,
      channel: "email",
      status: "manual-review",
      sent: false,
      error: { message: result.message },
    }, 202)
  }
  if (result.status === "failed" && result.channel === "email") {
    return json({
      ok: false,
      channel: "email",
      status: "failed",
      sent: false,
      error: { message: result.message },
    }, 503)
  }
  if (result.status === "failed" || result.status === "manual-review") {
    return json({
      ok: false,
      channel: "whatsapp",
      status: result.status,
      receipt: result.receipt,
      error: { message: "该 WhatsApp 回复未完成，请检查发送状态后重试。" },
    }, 409)
  }
  if (result.status === "forbidden") {
    return json({ ok: false, error: { message: "该会话为只读，当前角色不能回复。" } }, 403)
  }
  if (result.status === "not-found") {
    return json({ ok: false, error: { message: "未找到该会话。" } }, 404)
  }
  if (result.status === "invalid") {
    return json({
      ok: false,
      error: {
        ...("code" in result ? { code: result.code } : {}),
        message: result.message,
      },
    }, 400)
  }
  if (result.status === "unavailable") {
    return json({ ok: false, error: { message: result.message } }, 503)
  }
  return json({ ok: false, error: { message: "该会话通道不支持回复。" } }, 400)
}

type SendExecutionResult =
  | {
      ok: true
      summary: { sent: number; skipped: number; failed: number; duplicate: boolean }
    }
  | { ok: false; kind: "invalid" | "suppressed" | "manual-review" | "processing" | "failed"; message: string; code?: EmailErrorCode; safeToRetry?: boolean; definiteNonDelivery?: boolean }
  | { ok: false; kind: "quota-exceeded"; message: string; entitlementKey: string }

const EMAIL_PENDING_RECONCILE_AFTER_MS = 5 * 60_000

interface ExecuteSendInput {
  sendJobId?: string
  tenantId: string
  actorId: string
  campaignId: string
  conversationId?: string
  subject: string
  body: string
  recipients: EmailRecipient[]
  attachments?: ConversationReplyAttachment[]
  channelAccountId?: string
  idempotencyKey: string
  origin?: string
  context: EmailServerContext
  precomposed?: boolean
}

async function executeSend(input: ExecuteSendInput): Promise<SendExecutionResult> {
  if (!input.conversationId) return executeUnpacedSend(input)
  // Replies stay synchronous and their attachments/content never enter the campaign
  // queue. A small durable reservation shares the mailbox lock with campaign sends.
  const existing = await input.context.repository.getSendIdempotencyState(input.tenantId, input.idempotencyKey)
  if (existing) return executeUnpacedSend(input)
  const account = await input.context.repository.getConnectedChannelAccount(input.tenantId, input.channelAccountId)
  if (!account || !input.recipients[0]) return executeUnpacedSend(input)
  const claim = await input.context.campaignQueue.reserveReply({ version: 1, tenantId: input.tenantId, campaignId: input.campaignId,
    actorId: input.actorId, channelAccountId: account.id, recipient: input.recipients[0], subject: "", body: "", idempotencyKey: input.idempotencyKey, requestHash: "reply-reservation", mode: "reply-reservation",
  }, input.context.now)
  if (claim.status !== "claimed") return { ok: false, kind: "processing", message: "邮箱发送间隔或每日上限尚未满足，请稍后重试。" }
  try {
    const result = await executeUnpacedSend({ ...input, channelAccountId: account.id })
    const definitelyUnsent = !result.ok && (result.kind === "quota-exceeded" || result.kind === "invalid" || ("definiteNonDelivery" in result && result.definiteNonDelivery))
    await input.context.campaignQueue.finish(claim.item, result.ok ? "done" : definitelyUnsent ? "cancelled" : "held", input.context.now())
    return result
  } catch (error) { await input.context.campaignQueue.finish(claim.item, "held", input.context.now()); throw error }
}

async function executeUnpacedSend(input: ExecuteSendInput): Promise<SendExecutionResult> {
  const tenantId = input.tenantId
  const now = input.context.now()
  const requestHash = await emailSendRequestHash(input)
  const existingRecord = await input.context.repository.getSendIdempotencyState(
    tenantId,
    input.idempotencyKey,
  )
  if (existingRecord) {
    return reconcileEmailSendReplay({
      tenantId,
      idempotencyKey: input.idempotencyKey,
      requestHash,
      record: existingRecord,
      now,
      repository: input.context.repository,
    })
  }

  const connection = await input.context.repository.getConnectedChannelAccount(tenantId, input.channelAccountId)
  const emailRecipients = input.recipients.filter((recipient) => isValidEmailAddress(recipient.email))
  const readiness = emailCampaignReadiness({
    selectedLeadCount: input.recipients.length,
    emailLeadCount: emailRecipients.length,
    sequenceStepCount: input.subject.trim() && (input.body.trim() || input.attachments?.length) ? 1 : 0,
    sender: connection && { ...connection, sentToday: connection.sentTodayDate === todayKey(now, connection.timezone) ? connection.sentToday : 0 },
  })

  if (!connection || !readiness.canSend) {
    return {
      ok: false,
      kind: connection ? "invalid" : "failed",
      ...(connection ? {} : { code: "EMAIL_ACCOUNT_NOT_CONNECTED" as const }),
      message: connection ? readiness.blockers[0] ?? "当前邮件无法发送" : emailErrorMessage("EMAIL_ACCOUNT_NOT_CONNECTED"),
    }
  }

  const reservation = await input.context.repository.reserveSendIdempotency(
    tenantId,
    input.idempotencyKey,
    requestHash,
    now,
  )
  if (!reservation.reserved) {
    return reconcileEmailSendReplay({
      tenantId,
      idempotencyKey: input.idempotencyKey,
      requestHash,
      record: reservation.record,
      now,
      repository: input.context.repository,
    })
  }

  const transport = input.context.transportFactory(connection, input.context.env.EMAIL_CREDENTIAL_KEY)
  // Append the tenant's brand signature to the body ONCE, here — before buildEmailPreview computes
  // the per-recipient content that gets fingerprinted + sent, so the signature is part of the
  // approved+delivered body (never a send-time mutation the SMTP content-binding gate would reject).
  // Fail-open: getTenantEmailSignature returns null on any error, so sends are never blocked.
  const signature = input.precomposed ? null : await getTenantEmailSignature(tenantId, input.actorId)
  const composedBody = signature ? `${input.body.trimEnd()}\n\n${signature}` : input.body
  let sent = 0
  let skipped = input.recipients.length - emailRecipients.length
  let failed = 0
  let failureCode: EmailErrorCode | undefined
  let safeToRetry = false
  let definiteNonDelivery = false
  // Set when the quota gate blocks mid-loop. When nothing has sent yet we surface
  // this as a 402; once at least one message has sent we finish gracefully and
  // return the partial summary (already-sent credits stay committed).
  let quotaBlocked: { entitlementKey: string } | undefined
  for (const recipient of emailRecipients) {
    if (await input.context.repository.isSuppressed(tenantId, recipient.email)) {
      if (input.precomposed) {
        await input.context.repository.saveSendIdempotency(tenantId, input.idempotencyKey, "failed", now)
        return { ok: false, kind: "suppressed", definiteNonDelivery: true, message: "收件人已停止接收邮件。" }
      }
      skipped += 1
      continue
    }

    // Charge 1 lead.outreach credit per message actually sent. Reserve right
    // before the transport call; commit after a successful send, release on
    // failure. Suppressed recipients (above) and the replay/idempotency
    // short-circuits (earlier returns) are never charged.
    let reservation: QuotaReservation
    try {
      reservation = await reserveCredit({
        tenantId,
        actorId: input.actorId,
        entitlementKey: "lead.outreach",
        amount: 1,
      })
    } catch (error) {
      if (error instanceof QuotaExceededError) {
        quotaBlocked = { entitlementKey: error.entitlementKey }
        break
      }
      throw error
    }

    const preview = input.precomposed ? { subject: input.subject, text: input.body } : buildEmailPreview({
      subject: input.subject,
      body: composedBody,
      recipient,
    })
    const trackingLeadId = recipient.leadId ?? stableHash(recipient.email)
    const messageId = `<aivoya-${input.campaignId}-${trackingLeadId}@local>`

    const html = input.origin
      ? injectOpenTrackingPixel(htmlFromPlainText(preview.text), {
          origin: input.origin,
          tenantId,
          campaignId: input.campaignId,
          leadId: trackingLeadId,
          providerMessageId: messageId,
        })
      : htmlFromPlainText(preview.text)

    let providerMessageId = ""
    try {
      const result = await transport.sendMail({
        from: `${connection.displayName || connection.email} <${connection.email}>`,
        to: recipient.email,
        subject: preview.subject,
        text: preview.text,
        html,
        messageId,
        ...(input.attachments?.length
          ? { attachments: input.attachments.map(emailSendMailAttachment) }
          : {}),
      }) as { messageId?: string }
      providerMessageId = result.messageId ?? messageId
    } catch (error) {
      failed += 1
      const smtp = error as { code?: string; responseCode?: number }
      safeToRetry = smtp.code === "ECONNREFUSED" || smtp.code === "ENOTFOUND" || (typeof smtp.responseCode === "number" && smtp.responseCode >= 400 && smtp.responseCode < 500)
      const definitelyRejected = safeToRetry || smtp.code === "EAUTH" || (typeof smtp.responseCode === "number" && smtp.responseCode >= 500 && smtp.responseCode < 600)
      definiteNonDelivery = definitelyRejected
      if (input.precomposed && !definitelyRejected) {
        await reservation.commit().catch(() => undefined)
        await input.context.repository.saveSendIdempotency(tenantId, input.idempotencyKey, "manual-review", input.context.now()).catch(() => undefined)
        return { ok: false, kind: "manual-review", code: classifyEmailError(error) ?? "EMAIL_CONNECTION_TEMPORARILY_UNAVAILABLE", message: "邮件发送结果不确定，请人工核对后再操作。" }
      }
      // The send failed, so return the reserved credit.
      await reservation.release().catch(() => undefined)
      failureCode = classifyEmailError(error) ?? "EMAIL_CONNECTION_TEMPORARILY_UNAVAILABLE"
      if (failureCode === "EMAIL_AUTHENTICATION_FAILED") {
        await input.context.repository.markChannelAccountError(tenantId, connection.id, failureCode).catch(() => undefined)
      }
      await input.context.repository.recordSendAttempt({
        sendJobId: input.sendJobId,
        tenantId,
        campaignId: input.campaignId,
        leadId: recipient.leadId ?? stableHash(recipient.email),
        channelAccountId: connection.id,
        providerMessageId: "",
        status: "failed",
        error: failureCode,
        attemptedAt: now,
      })
      if (failureCode === "EMAIL_AUTHENTICATION_FAILED") break
      continue
    }

    sent += 1
    // The message sent, so turn the reservation into committed usage.
    await reservation.commit().catch(() => undefined)
    try {
      await input.context.repository.saveSendIdempotency(
        tenantId,
        input.idempotencyKey,
        "provider-accepted",
        now,
      )
    } catch {
      await input.context.repository.markSendIdempotencyManualReview(
        tenantId,
        input.idempotencyKey,
        requestHash,
        now,
      ).catch(() => false)
      return emailManualReviewResult()
    }
    try {
      await input.context.repository.recordSendAttempt({
        sendJobId: input.sendJobId,
        tenantId,
        campaignId: input.campaignId,
        leadId: recipient.leadId ?? stableHash(recipient.email),
        channelAccountId: connection.id,
        providerMessageId,
        status: "sent",
        attemptedAt: now,
      })
      await input.context.repository.recordOutboundMessage({
        tenantId,
        conversationId: input.conversationId,
        campaignId: input.campaignId,
        leadId: recipient.leadId,
        channelAccountId: connection.id,
        externalThreadId: `${input.campaignId}:${recipient.email}`,
        customerName: recipient.fullName,
        customerCompany: recipient.company,
        customerHandle: recipient.email,
        subject: preview.subject,
        originalText: preview.text,
        providerMessageId,
        sentAt: now,
        ...(input.attachments?.length
          ? {
              attachments: input.attachments.map((attachment) => ({
                fileName: attachment.filename,
                mimeType: attachment.contentType,
                size: conversationReplyAttachmentSize(attachment),
              })),
            }
          : {}),
      })
    } catch {
      await input.context.repository.saveSendIdempotency(
        tenantId,
        input.idempotencyKey,
        "manual-review",
        now,
      ).catch(() => undefined)
      return emailManualReviewResult()
    }
  }

  // Quota gate blocked mid-loop with nothing sent yet → surface a 402 and free
  // the idempotency reservation so a retry after the tenant tops up isn't treated
  // as a duplicate. If some messages already sent, fall through to the normal
  // partial summary below (already-committed credits stay charged).
  if (quotaBlocked && sent === 0) {
    await input.context.repository.saveSendIdempotency(tenantId, input.idempotencyKey, "failed", now).catch(() => undefined)
    return {
      ok: false,
      kind: "quota-exceeded",
      entitlementKey: quotaBlocked.entitlementKey,
      message: "额度不足，请购买额度或升级套餐",
    }
  }

  if (sent > 0) await input.context.repository.incrementSentToday(tenantId, connection.id, now, sent)
  if (sent === 0 && failed > 0) {
    await input.context.repository.saveSendIdempotency(tenantId, input.idempotencyKey, "failed", now)
    return {
      ok: false,
      kind: "failed",
      safeToRetry,
      definiteNonDelivery,
      ...(failureCode ? { code: failureCode } : {}),
      message: failureCode ? emailErrorMessage(failureCode) : "邮件服务商未接受本次发送，请稍后重试。",
    }
  }
  try {
    await input.context.repository.saveSendIdempotency(tenantId, input.idempotencyKey, "completed", now)
  } catch {
    return emailManualReviewResult()
  }

  return { ok: true, summary: { sent, skipped, failed, duplicate: false } }
}

async function reconcileEmailSendReplay(input: {
  tenantId: string
  idempotencyKey: string
  requestHash: string
  record: EmailSendIdempotencyRecord
  now: Date
  repository: EmailRepository
}): Promise<SendExecutionResult> {
  if (input.record.requestHash && input.record.requestHash !== input.requestHash) {
    return {
      ok: false,
      kind: "invalid",
      message: "该幂等键已用于不同的邮件请求。",
    }
  }
  if (input.record.state !== "pending") return replaySendResult(input.record.state)
  if (input.now.getTime() - input.record.updatedAt.getTime() <= EMAIL_PENDING_RECONCILE_AFTER_MS) {
    return replaySendResult("pending")
  }
  try {
    const reconciled = await input.repository.markSendIdempotencyManualReview(
      input.tenantId,
      input.idempotencyKey,
      input.record.requestHash,
      input.now,
    )
    if (!reconciled) {
      const latest = await input.repository.getSendIdempotencyState(input.tenantId, input.idempotencyKey)
      if (latest) {
        if (latest.requestHash && latest.requestHash !== input.requestHash) {
          return {
            ok: false,
            kind: "invalid",
            message: "该幂等键已用于不同的邮件请求。",
          }
        }
        if (latest.state !== "pending") return replaySendResult(latest.state)
      }
    }
  } catch {
    // The stale provider outcome is still ambiguous; surface manual review and retry persistence later.
  }
  return emailManualReviewResult()
}

function emailManualReviewResult(): SendExecutionResult {
  return {
    ok: false,
    kind: "manual-review",
    message: "邮件服务商已接受发送，但本地记录尚未完成，请人工核对。",
  }
}

function replaySendResult(state: EmailSendIdempotencyState): SendExecutionResult {
  if (state === "completed") {
    return { ok: true, summary: { sent: 0, skipped: 0, failed: 0, duplicate: true } }
  }
  if (state === "failed") {
    return {
      ok: false,
      kind: "failed",
      message: "邮件服务商未接受本次发送，请稍后重试。",
    }
  }
  if (state === "pending") {
    return {
      ok: false,
      kind: "processing",
      message: "邮件正在处理中，请稍后查看发送状态。",
    }
  }
  return {
    ok: false,
    kind: "manual-review",
    message: "邮件服务商已接受发送，但本地记录尚未完成，请人工核对。",
  }
}

function sendResponse(result: SendExecutionResult): Response {
  if (result.ok) return json({ ok: true, summary: result.summary })
  // Quota gate blocked before any message sent → HTTP 402 the client renders as
  // an "insufficient credits" prompt.
  if (result.kind === "quota-exceeded") {
    return json({ ok: false, error: { code: "QUOTA_EXCEEDED", message: result.message } }, 402)
  }
  return json({
    ok: false,
    ...(["failed", "manual-review"].includes(result.kind) ? { sent: false, status: result.kind } : {}),
    error: { ...(result.code ? { code: result.code } : {}), message: result.message },
  }, ["failed", "manual-review"].includes(result.kind) ? 503 : 400)
}

function normalizeSendRequest(value: Record<string, unknown>): Required<Pick<SendRequestBody, "subject" | "body" | "recipients">> & Pick<SendRequestBody, "channelAccountId"> {
  const subject = stringValue(value.subject)
  const body = stringValue(value.body)
  const recipients = Array.isArray(value.recipients)
    ? value.recipients.map(normalizeRecipient).filter((recipient): recipient is EmailRecipient => Boolean(recipient))
    : []
  return {
    ...(stringValue(value.channelAccountId) ? { channelAccountId: stringValue(value.channelAccountId) } : {}),
    subject,
    body,
    recipients,
  }
}

function normalizeRecipient(value: unknown): EmailRecipient | null {
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  const email = stringValue(record.email).toLowerCase()
  const fullName = stringValue(record.fullName) || stringValue(record.name) || "采购负责人"
  const company = stringValue(record.company) || "目标客户"
  if (!email && !company) return null
  return {
    ...(stringValue(record.leadId) ? { leadId: stringValue(record.leadId) } : {}),
    email,
    fullName,
    company,
  }
}

function draftAccount(input: ReturnType<typeof normalizeEmailConnectionInput>, encryptedSecret: string, now: Date, tenantId: string): ChannelAccountRecord {
  return {
    id: "draft",
    tenantId,
    ownerUserId: null,
    provider: input.providerId,
    email: input.email,
    displayName: input.email,
    status: "connected",
    authMode: input.authMode,
    smtpHost: input.smtpHost,
    smtpPort: input.smtpPort,
    imapHost: input.imapHost,
    imapPort: input.imapPort,
    security: input.security,
    username: input.username,
    encryptedSecret,
    dailyLimit: input.dailyLimit,
    minDelayMinutes: input.minDelayMinutes,
    replySyncEnabled: input.replySyncEnabled,
    sentToday: 0,
    sentTodayDate: todayKey(now),
    lastSentAt: null,
    timezone: "Asia/Shanghai",
    lastError: null,
    lastTestAt: now,
    createdAt: now,
    updatedAt: now,
  }
}

async function parseJsonBody(request: Request): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: Response }> {
  try {
    const body = await request.json()
    return body && typeof body === "object"
      ? { ok: true, body: body as Record<string, unknown> }
      : { ok: false, response: json({ ok: false, error: { message: "请求格式错误" } }, 400) }
  } catch {
    return { ok: false, response: json({ ok: false, error: { message: "请求格式错误" } }, 400) }
  }
}

async function parseConversationReplyBody(
  request: Request,
): Promise<
  | { ok: true; body: Record<string, unknown>; attachments: ConversationReplyAttachment[] }
  | { ok: false; response: Response }
> {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("multipart/form-data")) {
    const parsed = await parseJsonBody(request)
    return parsed.ok ? { ...parsed, attachments: [] } : parsed
  }
  try {
    const staged = stagedConversationReply(request)
    if (staged) {
      const body = parseConversationReplyPayload(staged.payload)
      if (!body) {
        return { ok: false, response: json({ ok: false, error: { message: "请求格式错误" } }, 400) }
      }
      const validationError = validateAttachmentSelection(staged.attachments.map((file) => ({
        name: file.filename,
        size: file.size,
        type: file.contentType,
      })))
      if (validationError) return attachmentValidationResponse(validationError)
      return {
        ok: true,
        body,
        attachments: staged.attachments.map((file) => ({
          filename: file.filename,
          contentType: file.contentType,
          size: file.size,
          path: file.path,
        })),
      }
    }
    const form = await request.formData()
    const payload = form.get("payload")
    if (typeof payload !== "string") {
      return { ok: false, response: json({ ok: false, error: { message: "请求格式错误" } }, 400) }
    }
    const body = parseConversationReplyPayload(payload)
    if (!body) {
      return { ok: false, response: json({ ok: false, error: { message: "请求格式错误" } }, 400) }
    }
    const files = form.getAll("attachments").filter((entry): entry is File => entry instanceof File)
    const validationError = validateAttachmentSelection(files.map((file) => ({
      name: file.name,
      size: file.size,
      type: file.type,
    })))
    if (validationError) return attachmentValidationResponse(validationError)
    const attachments: ConversationReplyAttachment[] = []
    for (const file of files) {
      attachments.push({
        filename: sanitizeAttachmentName(file.name),
        contentType: file.type || "application/octet-stream",
        size: file.size,
        content: Buffer.from(await file.arrayBuffer()),
      })
    }
    return { ok: true, body, attachments }
  } catch {
    return { ok: false, response: json({ ok: false, error: { message: "请求格式错误" } }, 400) }
  }
}

function parseConversationReplyPayload(payload: string): Record<string, unknown> | null {
  const body = JSON.parse(payload) as unknown
  return body && typeof body === "object" && !Array.isArray(body)
    ? body as Record<string, unknown>
    : null
}

function emailSendMailAttachment(
  attachment: ConversationReplyAttachment,
): EmailSendMailAttachment {
  const base = {
    filename: attachment.filename,
    contentType: attachment.contentType,
  }
  return "path" in attachment
    ? { ...base, path: attachment.path }
    : { ...base, content: attachment.content }
}

function conversationReplyAttachmentSize(
  attachment: ConversationReplyAttachment,
): number {
  return attachment.size ?? ("content" in attachment ? attachment.content.length : 0)
}

function attachmentValidationResponse(error: AttachmentValidationError) {
  const status = error.code === "unsupported-type" || error.code === "mime-mismatch"
    ? 415
    : error.code === "empty"
      ? 400
      : 413
  return {
    ok: false as const,
    response: json({ ok: false, error: { message: attachmentErrorMessage(error) } }, status),
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function emailApiError(error: unknown, protocol: "smtp" | "imap" = "smtp"): Response {
  if (error instanceof EmailConfigurationError) {
    return json({ ok: false, error: { code: error.code, message: error.message } }, 400)
  }
  if (error instanceof Error && error.message === "EMAIL_CREDENTIAL_KEY must be configured in production") {
    return json({
      ok: false,
      error: { code: "email_credential_key_missing", message: error.message },
    }, 500)
  }
  const code = classifyEmailError(error)
  return json({
    ok: false,
    error: { ...(code ? { code } : {}), message: code ? emailErrorMessage(code, protocol) : safeEmailError(error) },
  }, code === "EMAIL_CONNECTION_TEMPORARILY_UNAVAILABLE" ? 503 : 400)
}

function safeEmailError(error: unknown): string {
  if (error instanceof EmailConfigurationError) return error.message
  if (error instanceof Error && error.message.startsWith("请输入")) return error.message
  if (error instanceof Error && error.name === "AccountProviderConflictError") return error.message
  const code = classifyEmailError(error)
  if (code) return emailErrorMessage(code)
  return "邮件发送通道不可用。请确认 SMTP/IMAP 已开启，邮箱地址、服务器、端口和授权码正确。"
}

function safeEmailErrorMetadata(error: unknown) {
  const smtpError = error as {
    code?: unknown
    responseCode?: unknown
    command?: unknown
    errno?: unknown
    syscall?: unknown
    name?: unknown
  }
  return {
    name: typeof smtpError.name === "string" ? smtpError.name : "unknown",
    code: typeof smtpError.code === "string" ? smtpError.code : null,
    responseCode: typeof smtpError.responseCode === "number" ? smtpError.responseCode : null,
    command: typeof smtpError.command === "string" ? smtpError.command : null,
    errno: typeof smtpError.errno === "string" || typeof smtpError.errno === "number" ? smtpError.errno : null,
    syscall: typeof smtpError.syscall === "string" ? smtpError.syscall : null,
  }
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

async function emailSendRequestHash(input: {
  campaignId: string
  conversationId?: string
  subject: string
  body: string
  recipients: EmailRecipient[]
  attachments?: ConversationReplyAttachment[]
  channelAccountId?: string
}): Promise<string> {
  const attachments = []
  for (const attachment of input.attachments ?? []) {
    attachments.push({
      filename: attachment.filename,
      contentType: attachment.contentType,
      size: conversationReplyAttachmentSize(attachment),
      digest: await emailAttachmentDigest(attachment),
    })
  }
  const canonical = JSON.stringify({
    campaignId: input.campaignId,
    conversationId: input.conversationId ?? null,
    channelAccountId: input.channelAccountId ?? null,
    subject: input.subject,
    body: input.body,
    recipients: input.recipients.map((recipient) => ({
      leadId: recipient.leadId ?? null,
      email: recipient.email,
      fullName: recipient.fullName,
      company: recipient.company,
    })),
    attachments,
  })
  return createHash("sha256").update(canonical).digest("hex")
}

async function emailAttachmentDigest(attachment: ConversationReplyAttachment): Promise<string> {
  const hash = createHash("sha256")
  if ("content" in attachment) {
    hash.update(attachment.content)
  } else {
    for await (const chunk of createReadStream(attachment.path)) hash.update(chunk as Buffer)
  }
  return hash.digest("hex")
}

function stableHash(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}
