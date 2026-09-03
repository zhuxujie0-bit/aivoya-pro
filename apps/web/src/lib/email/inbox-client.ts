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
      error: { message: "无法连接邮件服务，请确认服务正在运行后重试。" },
    } as EmailApiResponse<T>
  }
}
