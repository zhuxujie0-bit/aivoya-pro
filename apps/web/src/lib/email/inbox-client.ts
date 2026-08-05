import type { EmailApiResponse, EmailClientConfig } from "./client"

export interface LiveConversationDto {
  id: string
  externalThreadId: string
  channel: string
  subject: string
  customerName: string
  customerCompany: string
  customerHandle: string
  intent: "询盘" | "要资料" | "约会议" | "砍价" | "一般沟通" | "投诉"
  language: string
  preview: string
  unread: number
  aiNote: string
  confidence: number
  lastMessageAt: string
  draft: {
    paragraphs: string[]
    evidence: Array<{ claim: string; confidence: number; providerId: string }>
  } | null
  messages: Array<{
    id: string
    direction: "incoming" | "outgoing"
    text: string
    createdAt: string
    attachment?: { name: string; size: number }
  }>
  customer?: {
    company: string
    country: string
    city: string
    contactName: string
    contactTitle: string
    stage: string
    scores: unknown
  }
}

export interface EmailSyncSummaryDto {
  accountId: string
  imported: number
  duplicates: number
  failed: number
  drafted: number
  error?: string
}

export interface GeneratedConversationDraftDto {
  intent: LiveConversationDto["intent"]
  confidence: number
  language: string
  aiNote: string
  paragraphs: string[]
  evidence: Array<{ claim: string; confidence: number; providerId: string }>
}

export async function listLiveConversations(
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ conversations: LiveConversationDto[] }>> {
  return request("/api/v1/conversations", { method: "GET" }, config)
}

export async function syncEmailNow(
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ summaries: EmailSyncSummaryDto[] }>> {
  return request("/api/v1/email-sync", { method: "POST" }, config)
}

export async function generateConversationDraft(
  conversationId: string,
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ draft: GeneratedConversationDraftDto }>> {
  return request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/draft`, { method: "POST" }, config)
}

async function request<T extends Record<string, unknown>>(
  path: string,
  init: RequestInit,
  config: EmailClientConfig,
): Promise<EmailApiResponse<T>> {
  const requestFetch = config.fetch ?? fetch
  const baseUrl = (config.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL)?.trim().replace(/\/+$/, "") ?? ""
  try {
    const response = await requestFetch(`${baseUrl}${path}`, init)
    return await response.json() as EmailApiResponse<T>
  } catch {
    return {
      ok: false,
      error: { message: "无法连接邮件服务，请确认服务正在运行后重试。" },
    } as EmailApiResponse<T>
  }
}
