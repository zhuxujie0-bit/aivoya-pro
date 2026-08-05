import nodemailer from "nodemailer"
import type SMTPTransport from "nodemailer/lib/smtp-transport"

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

export interface EmailServerEnv {
  EMAIL_CREDENTIAL_KEY?: string
}

export interface EmailServerContext {
  env: EmailServerEnv
  now: () => Date
  repository: EmailRepository
  transportFactory: EmailTransportFactory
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
}

export type EmailTransportFactory = (connection: ChannelAccountRecord, keyMaterial?: string) => EmailTransporter

export interface EmailRepository {
  listChannelAccounts(tenantId: string): Promise<ChannelAccountRecord[]>
  upsertChannelAccount(tenantId: string, input: UpsertChannelAccountInput): Promise<ChannelAccountRecord>
  getConnectedChannelAccount(tenantId: string, requestedId: string | undefined): Promise<ChannelAccountRecord | null>
  updateChannelAccountTested(tenantId: string, accountId: string, testedAt: Date): Promise<void>
  incrementSentToday(tenantId: string, accountId: string, sentAt: Date, count: number): Promise<void>
  isSuppressed(tenantId: string, email: string): Promise<boolean>
  isDuplicateSend(tenantId: string, idempotencyKey: string): Promise<boolean>
  saveSendIdempotency(tenantId: string, idempotencyKey: string): Promise<void>
  recordSendAttempt(input: RecordSendAttemptInput): Promise<void>
  recordOutboundMessage(input: RecordOutboundMessageInput): Promise<void>
  listMessages(tenantId: string): Promise<RecordOutboundMessageInput[]>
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
}

interface SendRequestBody {
  channelAccountId?: string
  campaignName?: string
  subject?: string
  body?: string
  recipients?: EmailRecipient[]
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
} = {}): EmailServerContext {
  return {
    env: input.env ?? {},
    now: input.now ?? (() => new Date()),
    repository: input.repository ?? createInMemoryEmailRepository(),
    transportFactory: input.transportFactory ?? createNodemailerTransport,
  }
}

export async function handleEmailApiRequest(request: Request, context: EmailServerContext): Promise<Response> {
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
    return handleConversationReply(decodeURIComponent(replyMatch[1]!), request, context)
  }

  return json({ ok: false, error: { message: "请求方法不支持" } }, 405)
}

export function createInMemoryEmailRepository(): EmailRepository {
  const accounts = new Map<string, ChannelAccountRecord>()
  const sendKeys = new Set<string>()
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
    async saveSendIdempotency(tenantId, idempotencyKey) {
      sendKeys.add(`${tenantId}:${idempotencyKey}`)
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
  return executeSend({
    campaignId,
    subject: body.subject,
    body: body.body,
    recipients: body.recipients,
    channelAccountId: body.channelAccountId,
    idempotencyKey: request.headers.get("Idempotency-Key") ?? `campaign:${campaignId}:${body.recipients.map((recipient) => recipient.email).join(",")}`,
    context,
  })
}

async function handleConversationReply(conversationId: string, request: Request, context: EmailServerContext): Promise<Response> {
  const parsed = await parseJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = normalizeSendRequest(parsed.body)
  return executeSend({
    campaignId: `conversation-${conversationId}`,
    conversationId,
    subject: body.subject || "Re:",
    body: body.body,
    recipients: body.recipients,
    channelAccountId: body.channelAccountId,
    idempotencyKey: request.headers.get("Idempotency-Key") ?? `reply:${conversationId}:${body.recipients.map((recipient) => recipient.email).join(",")}:${stableHash(body.body)}`,
    context,
  })
}

async function executeSend(input: {
  campaignId: string
  conversationId?: string
  subject: string
  body: string
  recipients: EmailRecipient[]
  channelAccountId?: string
  idempotencyKey: string
  context: EmailServerContext
}): Promise<Response> {
  if (await input.context.repository.isDuplicateSend(TENANT_ID, input.idempotencyKey)) {
    return json({ ok: true, summary: { sent: 0, skipped: 0, failed: 0, duplicate: true } })
  }

  const connection = await input.context.repository.getConnectedChannelAccount(TENANT_ID, input.channelAccountId)
  const emailRecipients = input.recipients.filter((recipient) => isValidEmail(recipient.email))
  const readiness = emailCampaignReadiness({
    selectedLeadCount: input.recipients.length,
    emailLeadCount: emailRecipients.length,
    sequenceStepCount: input.body.trim() && input.subject.trim() ? 1 : 0,
    sender: connection,
  })

  if (!connection || !readiness.canSend) {
    return json({ ok: false, error: { message: readiness.blockers[0] ?? "当前邮件无法发送" } }, 400)
  }

  const transport = input.context.transportFactory(connection, input.context.env.EMAIL_CREDENTIAL_KEY)
  let sent = 0
  let skipped = input.recipients.length - emailRecipients.length
  let failed = 0
  const now = input.context.now()

  for (const recipient of emailRecipients) {
    if (await input.context.repository.isSuppressed(TENANT_ID, recipient.email)) {
      skipped += 1
      continue
    }

    const preview = buildEmailPreview({
      subject: input.subject,
      body: input.body,
      recipient,
    })
    const messageId = `<aivoya-${input.campaignId}-${recipient.leadId ?? stableHash(recipient.email)}@local>`

    try {
      const result = await transport.sendMail({
        from: `${connection.displayName || connection.email} <${connection.email}>`,
        to: recipient.email,
        subject: preview.subject,
        text: preview.text,
        html: htmlFromPlainText(preview.text),
        messageId,
      }) as { messageId?: string }
      const providerMessageId = result.messageId ?? messageId
      sent += 1
      await input.context.repository.recordSendAttempt({
        tenantId: TENANT_ID,
        campaignId: input.campaignId,
        leadId: recipient.leadId ?? stableHash(recipient.email),
        channelAccountId: connection.id,
        providerMessageId,
        status: "sent",
        attemptedAt: now,
      })
      await input.context.repository.recordOutboundMessage({
        tenantId: TENANT_ID,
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
      })
    } catch (error) {
      failed += 1
      await input.context.repository.recordSendAttempt({
        tenantId: TENANT_ID,
        campaignId: input.campaignId,
        leadId: recipient.leadId ?? stableHash(recipient.email),
        channelAccountId: connection.id,
        providerMessageId: "",
        status: "failed",
        error: safeEmailError(error),
        attemptedAt: now,
      })
    }
  }

  if (sent > 0) await input.context.repository.incrementSentToday(TENANT_ID, connection.id, now, sent)
  await input.context.repository.saveSendIdempotency(TENANT_ID, input.idempotencyKey)

  return json({ ok: true, summary: { sent, skipped, failed, duplicate: false } })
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

function stableHash(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}
