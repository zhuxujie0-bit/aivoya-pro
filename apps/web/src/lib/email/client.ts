export interface EmailClientConfig {
  apiBaseUrl?: string
  fetch?: typeof fetch
  idempotencyKey?: string
}

export interface PublicChannelAccount {
  id: string
  providerId: string
  email: string
  displayName: string
  status: string
  smtpHost: string
  smtpPort: number
  imapHost: string
  imapPort: number
  security: string
  dailyLimit: number
  minDelayMinutes: number
  sentToday: number
  lastTestAt: string | null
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

export interface EmailRecipientInput {
  leadId?: string
  email: string
  fullName: string
  company: string
}

export type EmailApiResponse<T extends Record<string, unknown>> = T & {
  ok: boolean
  error?: {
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
  },
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ summary: { sent: number; skipped: number; failed: number; duplicate: boolean } }>> {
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
    }),
  }, config)
}

export async function sendConversationEmailReply(
  input: {
    conversationId: string
    subject: string
    body: string
    recipients: EmailRecipientInput[]
    channelAccountId?: string
  },
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ summary: { sent: number; skipped: number; failed: number; duplicate: boolean } }>> {
  return requestEmailApi(`/api/v1/conversations/${encodeURIComponent(input.conversationId)}/reply`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(config.idempotencyKey ? { "Idempotency-Key": config.idempotencyKey } : {}),
    },
    body: JSON.stringify({
      subject: input.subject,
      body: input.body,
      recipients: input.recipients,
      channelAccountId: input.channelAccountId,
    }),
  }, config)
}

export async function sendConversationReply(
  input: { conversationId: string; body: string },
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ summary: { sent: number } }>> {
  return requestEmailApi(`/api/v1/conversations/${encodeURIComponent(input.conversationId)}/reply`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(config.idempotencyKey ? { "Idempotency-Key": config.idempotencyKey } : {}),
    },
    body: JSON.stringify({ body: input.body }),
  }, config)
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
      error: { message: "邮件接口返回了无法识别的响应。" },
    }))
    return body as EmailApiResponse<T>
  } catch {
    return {
      ok: false,
      error: { message: "无法连接邮件服务，请确认服务正在运行后重试。" },
    } as EmailApiResponse<T>
  }
}

function normalizeApiBaseUrl(value: string | undefined): string {
  return value?.trim().replace(/\/+$/, "") ?? ""
}
