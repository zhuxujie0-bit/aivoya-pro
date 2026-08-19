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
  decryptEmailSecret,
  emailCampaignReadiness,
  encryptEmailSecret,
  htmlFromPlainText,
  normalizeEmailConnectionInput,
  publicChannelAccount,
  todayKey,
  type ChannelAccountRecord,
  type EmailRecipient,
} from "./email-service"
import type { RequestActor } from "./request-actor"
import { planMailboxRotation, type RotationMailbox } from "./email/mailbox-rotation"
import { stagedConversationReply } from "./conversation-reply-multipart"
import { WhatsAppSendConflictError } from "./whatsapp-prisma-repository"

export interface EmailServerEnv {
  EMAIL_CREDENTIAL_KEY?: string
}

export interface EmailServerContext {
  env: EmailServerEnv
  now: () => Date
  repository: EmailRepository
  transportFactory: EmailTransportFactory
  conversationService?: ConversationService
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
  listChannelAccounts(tenantId: string): Promise<ChannelAccountRecord[]>
  upsertChannelAccount(tenantId: string, input: UpsertChannelAccountInput): Promise<ChannelAccountRecord>
  getConnectedChannelAccount(tenantId: string, requestedId: string | undefined): Promise<ChannelAccountRecord | null>
  updateChannelAccountTested(tenantId: string, accountId: string, testedAt: Date): Promise<void>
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
  provider: string
  email: string
  displayName: string
  authMode: string
  smtpHost: string
  smtpPort: number
  imapHost: string
  imapPort: number
  security: string
  username: string
  encryptedSecret: string
  dailyLimit: number
  minDelayMinutes: number
  replySyncEnabled: boolean
  lastTestAt: Date
}

export interface RecordSendAttemptInput {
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
  /** When true (and no mailbox is pinned) fan the batch out across all mailboxes. */
  rotate?: boolean
}

const TENANT_ID = "default"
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
  const context: EmailServerContext = {
    env: input.env ?? {},
    now: input.now ?? (() => new Date()),
    repository: input.repository ?? createInMemoryEmailRepository(),
    transportFactory: input.transportFactory ?? createNodemailerTransport,
  }
  if (input.conversationRepository) {
    const transports = [
      new EmailConversationTransport(async ({ actor, conversation, request }) => {
        const result = await executeSend({
          tenantId: actor.tenantId,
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
  actor?: RequestActor,
): Promise<Response> {
  const url = new URL(request.url)
  const pathname = url.pathname

  if (!isEmailApiPath(pathname)) return json({ ok: false, error: { message: "接口不存在" } }, 404)

  if (pathname === "/api/v1/channel-accounts" && request.method === "GET") {
    const accounts = await context.repository.listChannelAccounts(TENANT_ID)
    return json({ ok: true, connections: accounts.map(publicChannelAccount) })
  }

  if (pathname === "/api/v1/channel-accounts/test" && request.method === "POST") {
    return handleTestConnection(request, context)
  }

  if (pathname === "/api/v1/channel-accounts" && request.method === "POST") {
    return handleSaveConnection(request, context)
  }

  const sendMatch = pathname.match(/^\/api\/v1\/campaigns\/([^/]+)\/send-now$/)
  if (sendMatch && request.method === "POST") {
    return handleCampaignSend(decodeURIComponent(sendMatch[1]!), request, context)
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
    async listChannelAccounts(tenantId) {
      return [...accounts.values()].filter((account) => account.tenantId === tenantId && account.provider !== "linkedin")
    },
    async upsertChannelAccount(tenantId, input) {
      const existing = [...accounts.values()].find((account) => account.tenantId === tenantId && account.email === input.email)
      const now = new Date(input.lastTestAt)
      const record: ChannelAccountRecord = {
        id: existing?.id ?? `account-${accounts.size + 1}`,
        tenantId,
        provider: input.provider,
        email: input.email,
        displayName: input.displayName,
        status: "connected",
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
        lastError: null,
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
      if (record && record.tenantId === tenantId) accounts.set(accountId, { ...record, lastTestAt: testedAt, updatedAt: testedAt })
    },
    async incrementSentToday(tenantId, accountId, sentAt, count) {
      const record = accounts.get(accountId)
      if (!record || record.tenantId !== tenantId) return
      const day = todayKey(sentAt)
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

export function createNodemailerTransport(connection: ChannelAccountRecord, keyMaterial?: string): EmailTransporter {
  const port = connection.smtpPort ?? 465
  const transporter = nodemailer.createTransport({
    host: connection.smtpHost ?? "",
    port,
    secure: connection.security !== "starttls" || port === 465,
    auth: {
      user: connection.username || connection.email,
      pass: decryptEmailSecret(connection.encryptedSecret, keyMaterial),
    },
    connectionTimeout: 12_000,
    greetingTimeout: 12_000,
    socketTimeout: 20_000,
  } satisfies SMTPTransport.Options)
  return {
    verify: () => transporter.verify(),
    sendMail: (message) => transporter.sendMail(message),
  }
}

async function handleTestConnection(request: Request, context: EmailServerContext): Promise<Response> {
  const parsed = await parseJsonBody(request)
  if (!parsed.ok) return parsed.response
  try {
    const input = normalizeEmailConnectionInput(parsed.body)
    const encryptedSecret = encryptEmailSecret(input.authSecret, context.env.EMAIL_CREDENTIAL_KEY)
    const draft = draftAccount(input, encryptedSecret, context.now())
    await context.transportFactory(draft, context.env.EMAIL_CREDENTIAL_KEY).verify()
    return json({ ok: true })
  } catch (error) {
    console.warn("[email] SMTP connection test failed", safeEmailErrorMetadata(error))
    return json({ ok: false, error: { message: safeEmailError(error) } }, 400)
  }
}

async function handleSaveConnection(request: Request, context: EmailServerContext): Promise<Response> {
  const parsed = await parseJsonBody(request)
  if (!parsed.ok) return parsed.response
  try {
    const input = normalizeEmailConnectionInput(parsed.body)
    const encryptedSecret = encryptEmailSecret(input.authSecret, context.env.EMAIL_CREDENTIAL_KEY)
    const draft = draftAccount(input, encryptedSecret, context.now())
    await context.transportFactory(draft, context.env.EMAIL_CREDENTIAL_KEY).verify()
    const connection = await context.repository.upsertChannelAccount(TENANT_ID, {
      provider: input.providerId,
      email: input.email,
      displayName: input.email,
      authMode: "smtp",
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
    console.warn("[email] SMTP account save failed", safeEmailErrorMetadata(error))
    return json({ ok: false, error: { message: safeEmailError(error) } }, 400)
  }
}

async function handleCampaignSend(campaignId: string, request: Request, context: EmailServerContext): Promise<Response> {
  const parsed = await parseJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = normalizeSendRequest(parsed.body)
  const idempotencyKey = request.headers.get("Idempotency-Key")
    ?? `campaign:${campaignId}:${body.recipients.map((recipient) => recipient.email).join(",")}`
  // Rotate across every connected mailbox when asked to and no single mailbox is
  // pinned; otherwise keep the original single-mailbox behaviour.
  if (body.rotate && !body.channelAccountId) {
    return sendResponse(await executeRotatedSend({
      campaignId,
      subject: body.subject,
      body: body.body,
      recipients: body.recipients,
      idempotencyKey,
      context,
    }))
  }
  return sendResponse(await executeSend({
    campaignId,
    subject: body.subject,
    body: body.body,
    recipients: body.recipients,
    channelAccountId: body.channelAccountId,
    idempotencyKey,
    context,
  }))
}

async function handleConversationReply(
  conversationId: string,
  request: Request,
  context: EmailServerContext,
  actor: RequestActor | undefined,
): Promise<Response> {
  const parsed = await parseConversationReplyBody(request)
  if (!parsed.ok) return parsed.response
  const body = normalizeSendRequest(parsed.body)
  if (!actor || !context.conversationService) {
    return json({ ok: false, error: { message: "未找到该会话。" } }, 404)
  }
  const idempotencyKey = request.headers.get("Idempotency-Key")
    ?? `reply:${conversationId}:${body.recipients.map((recipient) => recipient.email).join(",")}:${stableHash(
      `${body.body}\u0000${parsed.attachments.map((item) => `${item.filename}:${conversationReplyAttachmentSize(item)}`).join(",")}`,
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
      error: { message: result.message },
    }, 202)
  }
  if (result.status === "failed" && result.channel === "email") {
    return json({
      ok: false,
      channel: "email",
      status: "failed",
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
    return json({ ok: false, error: { message: result.message } }, 400)
  }
  if (result.status === "unavailable") {
    return json({ ok: false, error: { message: result.message } }, 503)
  }
  return json({ ok: false, error: { message: "该会话通道不支持回复。" } }, 400)
}

type SendExecutionResult =
  | {
      ok: true
      summary: {
        sent: number
        skipped: number
        failed: number
        duplicate: boolean
        /** Recipients that exceeded today's total mailbox capacity (rotated sends only). */
        deferred?: number
        /** Number of mailboxes a rotated send fanned out across. */
        mailboxesUsed?: number
      }
    }
  | { ok: false; kind: "invalid" | "manual-review" | "processing" | "failed"; message: string }

const EMAIL_PENDING_RECONCILE_AFTER_MS = 5 * 60_000

async function executeSend(input: {
  tenantId?: string
  campaignId: string
  conversationId?: string
  subject: string
  body: string
  recipients: EmailRecipient[]
  attachments?: ConversationReplyAttachment[]
  channelAccountId?: string
  idempotencyKey: string
  context: EmailServerContext
}): Promise<SendExecutionResult> {
  const tenantId = input.tenantId ?? TENANT_ID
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
  const emailRecipients = input.recipients.filter((recipient) => isValidEmail(recipient.email))
  const readiness = emailCampaignReadiness({
    selectedLeadCount: input.recipients.length,
    emailLeadCount: emailRecipients.length,
    sequenceStepCount: input.subject.trim() && (input.body.trim() || input.attachments?.length) ? 1 : 0,
    sender: connection,
  })

  if (!connection || !readiness.canSend) {
    return { ok: false, kind: "invalid", message: readiness.blockers[0] ?? "当前邮件无法发送" }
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
  let sent = 0
  let skipped = input.recipients.length - emailRecipients.length
  let failed = 0
  for (const recipient of emailRecipients) {
    if (await input.context.repository.isSuppressed(tenantId, recipient.email)) {
      skipped += 1
      continue
    }

    const preview = buildEmailPreview({
      subject: input.subject,
      body: input.body,
      recipient,
    })
    const messageId = `<aivoya-${input.campaignId}-${recipient.leadId ?? stableHash(recipient.email)}@local>`

    let providerMessageId = ""
    try {
      const result = await transport.sendMail({
        from: `${connection.displayName || connection.email} <${connection.email}>`,
        to: recipient.email,
        subject: preview.subject,
        text: preview.text,
        html: htmlFromPlainText(preview.text),
        messageId,
        ...(input.attachments?.length
          ? { attachments: input.attachments.map(emailSendMailAttachment) }
          : {}),
      }) as { messageId?: string }
      providerMessageId = result.messageId ?? messageId
    } catch (error) {
      failed += 1
      await input.context.repository.recordSendAttempt({
        tenantId,
        campaignId: input.campaignId,
        leadId: recipient.leadId ?? stableHash(recipient.email),
        channelAccountId: connection.id,
        providerMessageId: "",
        status: "failed",
        error: safeEmailError(error),
        attemptedAt: now,
      })
      continue
    }

    sent += 1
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

  if (sent > 0) await input.context.repository.incrementSentToday(tenantId, connection.id, now, sent)
  if (sent === 0 && failed > 0) {
    await input.context.repository.saveSendIdempotency(tenantId, input.idempotencyKey, "failed", now)
    return {
      ok: false,
      kind: "failed",
      message: "邮件服务商未接受本次发送，请稍后重试。",
    }
  }
  try {
    await input.context.repository.saveSendIdempotency(tenantId, input.idempotencyKey, "completed", now)
  } catch {
    return emailManualReviewResult()
  }

  return { ok: true, summary: { sent, skipped, failed, duplicate: false } }
}

/**
 * Fan a batch of recipients out across every eligible mailbox for the tenant,
 * respecting each mailbox's remaining daily capacity and warming status. Each
 * per-mailbox slice is sent through the existing single-mailbox `executeSend`
 * path so all idempotency, suppression, logging and counter behaviour is reused.
 */
export async function executeRotatedSend(input: {
  tenantId?: string
  campaignId: string
  subject: string
  body: string
  recipients: EmailRecipient[]
  attachments?: ConversationReplyAttachment[]
  idempotencyKey: string
  context: EmailServerContext
  warmingDailyCap?: number
  maxPerMailbox?: number
}): Promise<SendExecutionResult> {
  const tenantId = input.tenantId ?? TENANT_ID
  const today = todayKey(input.context.now())
  const accounts = await input.context.repository.listChannelAccounts(tenantId)
  const mailboxes: RotationMailbox[] = accounts.map((account) => ({
    id: account.id,
    email: account.email,
    status: account.status,
    dailyLimit: account.dailyLimit,
    sentToday: account.sentToday,
    sentTodayDate: account.sentTodayDate,
  }))

  const validRecipients = input.recipients.filter((recipient) => isValidEmail(recipient.email))
  const invalidCount = input.recipients.length - validRecipients.length

  const plan = planMailboxRotation(mailboxes, validRecipients, {
    today,
    ...(input.warmingDailyCap !== undefined ? { warmingDailyCap: input.warmingDailyCap } : {}),
    ...(input.maxPerMailbox !== undefined ? { maxPerMailbox: input.maxPerMailbox } : {}),
  })

  if (plan.assignments.length === 0) {
    const message = plan.eligibleMailboxCount === 0
      ? "没有可用的发信邮箱，请先连接邮箱。"
      : "所有邮箱今日发信额度已用完，请稍后再试。"
    return { ok: false, kind: "invalid", message }
  }

  let sent = 0
  let failed = 0
  let skipped = invalidCount
  let mailboxesUsed = 0

  for (const assignment of plan.assignments) {
    const result = await executeSend({
      tenantId,
      campaignId: input.campaignId,
      subject: input.subject,
      body: input.body,
      recipients: assignment.recipients,
      ...(input.attachments ? { attachments: input.attachments } : {}),
      channelAccountId: assignment.mailboxId,
      // Distinct key per mailbox so each slice reserves idempotency independently.
      idempotencyKey: `${input.idempotencyKey}:mb:${assignment.mailboxId}`,
      context: input.context,
    })
    if (result.ok) {
      sent += result.summary.sent
      failed += result.summary.failed
      skipped += result.summary.skipped
      if (result.summary.sent > 0) mailboxesUsed += 1
    } else {
      // A slice that could not send at all counts as failures, not a hard stop:
      // other mailboxes should still deliver their share.
      failed += assignment.recipients.length
    }
  }

  if (sent === 0 && failed > 0) {
    return { ok: false, kind: "failed", message: "邮件服务商未接受本次发送，请稍后重试。" }
  }

  return {
    ok: true,
    summary: {
      sent,
      skipped,
      failed,
      duplicate: false,
      deferred: plan.deferred.length,
      mailboxesUsed,
    },
  }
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
  return json({
    ok: false,
    ...(result.kind === "failed" ? { status: "failed" } : {}),
    error: { message: result.message },
  }, result.kind === "failed" ? 503 : 400)
}

function normalizeSendRequest(value: Record<string, unknown>): Required<Pick<SendRequestBody, "subject" | "body" | "recipients">> & Pick<SendRequestBody, "channelAccountId" | "rotate"> {
  const subject = stringValue(value.subject)
  const body = stringValue(value.body)
  const recipients = Array.isArray(value.recipients)
    ? value.recipients.map(normalizeRecipient).filter((recipient): recipient is EmailRecipient => Boolean(recipient))
    : []
  return {
    ...(stringValue(value.channelAccountId) ? { channelAccountId: stringValue(value.channelAccountId) } : {}),
    ...(value.rotate === true ? { rotate: true } : {}),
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

function draftAccount(input: ReturnType<typeof normalizeEmailConnectionInput>, encryptedSecret: string, now: Date): ChannelAccountRecord {
  return {
    id: "draft",
    tenantId: TENANT_ID,
    provider: input.providerId,
    email: input.email,
    displayName: input.email,
    status: "connected",
    authMode: "smtp",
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

function safeEmailError(error: unknown): string {
  if (error instanceof Error && error.message.startsWith("请输入")) return error.message
  if (error instanceof Error && error.name === "AccountProviderConflictError") return error.message
  const smtpError = error as { code?: unknown; responseCode?: unknown }
  if (smtpError.code === "EAUTH" || smtpError.responseCode === 535) {
    return "邮箱服务器拒绝登录。请确认邮箱地址、第三方客户端安全密码和 SMTP 权限。"
  }
  if (smtpError.code === "ETIMEDOUT" || smtpError.code === "ECONNECTION") {
    return "连接邮箱服务器超时。请确认 SMTP 服务器、端口和网络连接。"
  }
  if (smtpError.code === "ESOCKET") {
    return "无法建立安全的 SMTP 连接。请确认端口与 SSL/TLS 设置匹配。"
  }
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

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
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
