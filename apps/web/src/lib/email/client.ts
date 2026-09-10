import { markLocalError } from '@/i18n/local-error'

import {
  attachmentErrorMessage,
  sanitizeAttachmentName,
  validateAttachmentSelection,
} from "./attachment-rules"

export interface EmailClientConfig {
  apiBaseUrl?: string
  fetch?: typeof fetch
  idempotencyKey?: string
}

export interface PublicChannelAccount {
  id: string
  ownerUserId: string | null
  providerId: string
  email: string
  displayName: string
  status: string
  smtpHost: string
  smtpPort: number
  imapHost: string
  imapPort: number | null
  security: string
  dailyLimit: number
  minDelayMinutes: number
  sentToday: number
  lastTestAt: string | null
  replySyncEnabled: boolean
  lastError: "EMAIL_AUTHENTICATION_FAILED" | "EMAIL_CONNECTION_TEMPORARILY_UNAVAILABLE" | "EMAIL_ACCOUNT_NOT_CONNECTED" | null
}

export interface EmailProviderPreset {
  id: string
  label: string
  smtp: { host: string; port: number; security: "ssl" | "starttls" }
  imap: { host: string; port: number | null }
  authMode: "app-password"
  status: "supported" | "unsupported"
  instructions: string
  /** 服务商开启 IMAP/SMTP、生成授权码的官方页面；没有稳定入口的留空。 */
  helpUrl?: string
  dailyLimit: number
  minDelayMinutes: number
}

export interface EmailConnectionInput {
  providerId: string
  email: string
  authSecret: string
  username?: string
  smtpHost?: string
  smtpPort?: number
  imapHost?: string
  imapPort?: number
  security?: "ssl" | "starttls"
  dailyLimit?: number
  minDelayMinutes?: number
  replySyncEnabled?: boolean
}

export async function listEmailProviderPresets(
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ providers: EmailProviderPreset[] }>> {
  return requestEmailApi("/api/v1/channel-accounts/providers", { method: "GET" }, config)
}

export interface EmailRecipientInput {
  leadId?: string
  email: string
  fullName: string
  company: string
}

export type EmailApiResponse<T extends Record<string, unknown>> = T & {
  ok: boolean
  error?: {
    code?: string
    message?: string
  }
}

export async function listChannelAccounts(
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ connections: PublicChannelAccount[] }>> {
  return requestEmailApi("/api/v1/channel-accounts", { method: "GET" }, config)
}

export async function testChannelAccount(
  input: EmailConnectionInput,
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<Record<string, never>>> {
  return requestEmailApi("/api/v1/channel-accounts/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }, config)
}

export async function saveChannelAccount(
  input: EmailConnectionInput,
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ connection: PublicChannelAccount }>> {
  return requestEmailApi("/api/v1/channel-accounts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }, config)
}

export async function sendCampaignEmailNow(
  input: {
    campaignId: string
    campaignName: string
    subject: string
    body: string
    recipients: EmailRecipientInput[]
    channelAccountId?: string
    /** Fan the batch out across every connected mailbox (ignored when a mailbox is pinned). */
    rotate?: boolean
  },
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ status?: "sent" | "queued"; nextAttemptAt?: string; summary: { sent: number; skipped: number; failed: number; duplicate: boolean; queued?: number; deferred?: number; mailboxesUsed?: number } }>> {
  return requestEmailApi(`/api/v1/campaigns/${encodeURIComponent(input.campaignId)}/send-now`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(config.idempotencyKey ? { "Idempotency-Key": config.idempotencyKey } : {}),
    },
    body: JSON.stringify({
      campaignName: input.campaignName,
      subject: input.subject,
      body: input.body,
      recipients: input.recipients,
      channelAccountId: input.channelAccountId,
      ...(input.rotate ? { rotate: true } : {}),
    }),
  }, config)
}

export interface ConversationReplyInput {
  conversationId: string
  subject: string
  body: string
  recipients: EmailRecipientInput[]
  attachments?: File[]
  /** Compatibility only. The server always uses the persisted conversation account. */
  channelAccountId?: string
}

export interface ConversationReplyReceipt {
  jobId: string
  jobStatus: string
  conversationId: string
  messageId: string
  messageStatus: string
}

export async function sendConversationReply(
  input: ConversationReplyInput,
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{
  summary?: { sent: number; skipped: number; failed: number; duplicate: boolean }
  channel?: "email" | "whatsapp"
  status?: "sent" | "queued" | "processing" | "completed" | "failed" | "manual-review"
  receipt?: ConversationReplyReceipt
}>> {
  const attachments = input.attachments ?? []
  const validationError = validateAttachmentSelection(attachments)
  if (validationError) {
    return {
      ok: false,
      error: { message: attachmentErrorMessage(validationError) },
    }
  }
  const payload = {
    subject: input.subject,
    body: input.body,
    recipients: input.recipients,
  }
  const body = attachments.length ? multipartReply(payload, attachments) : JSON.stringify(payload)
  return requestEmailApi(`/api/v1/conversations/${encodeURIComponent(input.conversationId)}/reply`, {
    method: "POST",
    headers: {
      ...(!attachments.length ? { "Content-Type": "application/json" } : {}),
      ...(config.idempotencyKey ? { "Idempotency-Key": config.idempotencyKey } : {}),
    },
    body,
  }, config)
}

export async function sendConversationEmailReply(
  input: {
    conversationId: string
    subject: string
    body: string
    recipients: EmailRecipientInput[]
    channelAccountId?: string
    attachments?: File[]
  },
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ summary: { sent: number; skipped: number; failed: number; duplicate: boolean } }>> {
  const attachments = input.attachments ?? []
  const validationError = validateAttachmentSelection(attachments)
  if (validationError) {
    return {
      ok: false,
      error: { message: attachmentErrorMessage(validationError) },
    } as EmailApiResponse<{ summary: { sent: number; skipped: number; failed: number; duplicate: boolean } }>
  }

  const payload = {
    subject: input.subject,
    body: input.body,
    recipients: input.recipients,
    channelAccountId: input.channelAccountId,
  }
  const body = attachments.length ? multipartReply(payload, attachments) : JSON.stringify(payload)
  return requestEmailApi(`/api/v1/conversations/${encodeURIComponent(input.conversationId)}/reply`, {
    method: "POST",
    headers: {
      ...(!attachments.length ? { "Content-Type": "application/json" } : {}),
      ...(config.idempotencyKey ? { "Idempotency-Key": config.idempotencyKey } : {}),
    },
    body,
  }, config)
}

function multipartReply(payload: Record<string, unknown>, attachments: readonly File[]): FormData {
  const form = new FormData()
  form.append("payload", JSON.stringify(payload))
  for (const file of attachments) form.append("attachments", file, sanitizeAttachmentName(file.name))
  return form
}

async function requestEmailApi<T extends Record<string, unknown>>(
  path: string,
  init: RequestInit,
  config: EmailClientConfig,
): Promise<EmailApiResponse<T>> {
  const requestFetch = config.fetch ?? fetch
  try {
    const response = await requestFetch(`${normalizeApiBaseUrl(config.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL)}${path}`, init)
    const body = await response.json().catch(() => ({
      ok: false,
      error: markLocalError({ message: "邮件接口返回了无法识别的响应。" }, { key: 'settings.email.malformedResponse' }),
    }))
    return body as EmailApiResponse<T>
  } catch {
    return {
      ok: false,
      error: markLocalError({ message: "无法连接邮件服务，请确认服务正在运行后重试。" }, { key: 'settings.email.serviceUnavailable' }),
    } as EmailApiResponse<T>
  }
}

function normalizeApiBaseUrl(value: string | undefined): string {
  return value?.trim().replace(/\/+$/, "") ?? ""
}
