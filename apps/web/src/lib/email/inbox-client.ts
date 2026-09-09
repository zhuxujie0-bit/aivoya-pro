import { markLocalError } from '@/i18n/local-error'

import type { EmailApiResponse, EmailClientConfig } from "./client"

export const LIVE_CONVERSATION_CATEGORY_FILTERS = [
  "all_valid",
  "customer_buyer",
  "qualified_prospect",
  "uncertain",
] as const

export type LiveConversationCategoryFilter = typeof LIVE_CONVERSATION_CATEGORY_FILTERS[number]
export type VisibleSalesCategory = Exclude<LiveConversationCategoryFilter, "all_valid">
export type SalesMailCategoryDto =
  | VisibleSalesCategory
  | "marketing_newsletter"
  | "personal_internal"
  | "transactional_system"
  | "out_of_office"
  | "bounce"
  | "spam_phishing"

export interface LiveConversationCountsDto {
  all_valid: number
  customer_buyer: number
  qualified_prospect: number
  uncertain: number
  unreadCount: number
  averageFirstResponseMinutes: number | null
}

export interface LiveConversationDto {
  id: string
  externalThreadId: string
  channel?: "email" | "linkedin" | "whatsapp"
  status?: string
  channelAccountId?: string | null
  ownerUserId?: string | null
  canReply?: boolean
  subject: string
  customerName: string | null
  customerCompany?: string | null
  customerHandle: string
  intent: "询盘" | "要资料" | "约会议" | "砍价" | "一般沟通" | "投诉"
  language: string
  preview: string
  unread: number
  starred?: boolean
  read?: boolean
  archived?: boolean
  aiNote?: string
  confidence: number
  salesCategory?: VisibleSalesCategory
  salesClassificationConfidence?: number | null
  leadId?: string | null
  credibilityScore?: number | null
  maturityScore?: number | null
  priorityScore?: number | null
  conversionProbability?: number | null
  conversionState?: "uncalibrated" | "calibrated"
  conversionEstimate?: {
    valuePercent: number | null
    state: "estimated" | "insufficient_data"
    label: string
    version: string | null
    reasons: string[]
    asOf: string | null
    dataCompleteness: number
  }
  scoreUpdatedAt?: string | null
  lastMessageAt: string
  draft?: {
    paragraphs: string[]
    evidence: Array<{ claim: string; confidence: number; providerId: string }>
  } | null
  messages: Array<{
    id: string
    direction: "incoming" | "outgoing"
    text: string
    translatedText?: string | null
    translatedLanguage?: string | null
    translatedAt?: string | null
    status?: string
    createdAt: string
    attachment?: { name: string; size: number; mimeType?: string; url?: string }
    attachments?: Array<{ name: string; mimeType: string; size: number; url?: string }>
  }>
  customer?: {
    company: string | null
    country: string
    city: string
    contactName: string | null
    contactTitle: string
    stage: string
    scores: unknown
  }
}

export interface EmailSyncSummaryDto {
  accountId: string
  accepted: number
  uncertain: number
  excluded: number
  duplicate: number
  failed: number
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

export interface AutonomousReplyRunDto {
  id: string
  tenantId: string
  conversationId: string
  messageUid: string
  leadId: string | null
  status: "sent" | "held" | "skipped" | "error"
  reason: string | null
  inboundVerdict: string | null
  inboundReason: string | null
  sendPreflightOk: boolean | null
  sendPreflightReason: string | null
  draftVerdict: string | null
  draftReason: string | null
  attachmentDecision: string | null
  attachmentReasons: string[] | null
  draftBody: string | null
  draftLanguage: string | null
  draftChars: number | null
  draftMs: number | null
  totalMs: number | null
  createdAt: string
}

export async function listLiveConversations(
  config: EmailClientConfig & { category?: LiveConversationCategoryFilter } = {},
): Promise<EmailApiResponse<{
  conversations: LiveConversationDto[]
  counts?: LiveConversationCountsDto
}>> {
  const category = config.category
  const path = category
    ? `/api/v1/conversations?category=${encodeURIComponent(category)}`
    : "/api/v1/conversations"
  return request(path, { method: "GET" }, config)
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

export async function listAutonomousReplyRuns(
  conversationId: string,
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ runs: AutonomousReplyRunDto[] }>> {
  return request(
    `/api/v1/inbox/autonomous-reply-runs?conversationId=${encodeURIComponent(conversationId)}`,
    { method: "GET" },
    config,
  )
}

export interface MessageTranslationDto {
  messageId: string
  translatedText: string
  translatedLanguage: string
  translatedAt: string
  cached: boolean
}

export async function translateConversationMessage(
  conversationId: string,
  messageId: string,
  targetLanguage: string,
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ translation: MessageTranslationDto }>> {
  return request(
    `/api/v1/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/translate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetLanguage }),
    },
    config,
  )
}

export interface ConversationUserStateDto {
  starred: boolean
  read: boolean
  archived: boolean
}

export async function setConversationState(
  conversationId: string,
  patch: Partial<ConversationUserStateDto>,
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ state: ConversationUserStateDto }>> {
  return request(`/api/v1/conversations/${encodeURIComponent(conversationId)}/state`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  }, config)
}

export async function setConversationSalesCategory(
  input: {
    conversationId: string
    salesCategory: SalesMailCategoryDto
    reason?: string
    idempotencyKey: string
  },
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{
  conversation: {
    id: string
    salesCategory: SalesMailCategoryDto
    leadId: string | null
    salesClassificationConfidence: number | null
  }
}>> {
  return request(`/api/v1/conversations/${encodeURIComponent(input.conversationId)}/sales-category`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": input.idempotencyKey,
    },
    body: JSON.stringify({
      salesCategory: input.salesCategory,
      ...(input.reason ? { reason: input.reason } : {}),
    }),
  }, config)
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
      error: markLocalError({ message: "无法连接邮件服务，请确认服务正在运行后重试。" }, { key: 'settings.email.serviceUnavailable' }),
    } as EmailApiResponse<T>
  }
}
