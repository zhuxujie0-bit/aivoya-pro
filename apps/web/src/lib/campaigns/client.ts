import { markLocalError } from '@/i18n/local-error'

export interface CampaignsClientConfig {
  apiBaseUrl?: string
  fetch?: typeof fetch
  signal?: AbortSignal
}

export interface CampaignMetricsSummary {
  sent: number
  openRate: string | null
  replyRate: string | null
  bounceRate: string | null
  replied: number
  bounced: number
  unsubscribed: number
}

export interface CampaignDto {
  dailyLimit?: number
  minDelayMinutes?: number
  timezone?: string
  id: string
  name: string
  channel: string
  status: "draft" | "running" | "paused" | "done"
  statusLabel: string
  audienceCount: number
  reached: number
  metrics: CampaignMetricsSummary
  createdAt: string
  startedAt?: string | null
  pendingReviewCount?: number
  materialization?: {
    status: "pending" | "ready" | "failed"
    errorCode: string | null
    attempts: number
    updatedAt: string | null
  }
}

export interface CampaignStepDto {
  id: string
  position: number
  dayOffset: number
  channel: string
  subject: string
  body: string
}

export interface AudienceMemberDto {
  leadId: string
  company: string
  contactName: string
  email: string
  stage: string
}

export interface CampaignMetricsDto extends CampaignMetricsSummary {
  opened: number
  audienceCount: number
}

/** One day of the 近30天效果趋势 chart — cumulative counts (server: CampaignTrendPoint). */
export interface CampaignTrendPointDto {
  date: string
  reached: number
  opened: number
  replied: number
}

export interface ReviewItemDto {
  messageId: string
  campaignId: string
  campaignName: string
  leadCompany: string
  recipient: string
  channel: string
  status: string
  subject: string
  body: string
  submittedBy: "zhibi"
  createdAt: string
}

export interface CreateCampaignInput {
  dailyLimit?: number
  minDelayMinutes?: number
  timezone?: string
  name: string
  channel?: string
  steps?: Array<{ position: number; dayOffset: number; channel: string; subject: string; body: string }>
  leadIds?: string[]
}

export type CampaignStatus = "draft" | "running" | "paused" | "done"
export const CAMPAIGN_REVIEWS_CHANGED_EVENT = "aivoya:campaign-reviews-changed"

function notifyCampaignReviewsChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CAMPAIGN_REVIEWS_CHANGED_EVENT))
}

export interface CampaignExecutionBlockerDto {
  code: "unsupported_step_channel"
  channels: string[]
  stepIds: string[]
  message: string
}

export interface CampaignExecutionDto {
  executable: boolean
  blockers: CampaignExecutionBlockerDto[]
}

export type CampaignsApiResponse<T extends Record<string, unknown>> = T & {
  ok: boolean
  error?: {
    category?: string
    message?: string
    retryable?: boolean
  }
}

export function normalizeCampaignsApiBaseUrl(value: string | undefined): string {
  return value?.trim().replace(/\/+$/, "") ?? ""
}

export async function listCampaigns(
  config: CampaignsClientConfig = {},
): Promise<CampaignsApiResponse<{ campaigns: CampaignDto[] }>> {
  return requestCampaignsApi("/api/v1/campaigns", { method: "GET" }, config)
}

export async function createCampaign(
  input: CreateCampaignInput,
  config: CampaignsClientConfig = {},
): Promise<CampaignsApiResponse<{ campaign: CampaignDto }>> {
  return requestCampaignsApi("/api/v1/campaigns", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }, config)
}

export async function getCampaign(
  id: string,
  config: CampaignsClientConfig = {},
): Promise<CampaignsApiResponse<{
  campaign: CampaignDto
  steps: CampaignStepDto[]
  audience: AudienceMemberDto[]
  metrics: CampaignMetricsDto
  trend: CampaignTrendPointDto[]
  execution: CampaignExecutionDto
  reviews?: ReviewItemDto[]
  sender?: { id: string; email: string } | null
}>> {
  return requestCampaignsApi(`/api/v1/campaigns/${encodeURIComponent(id)}`, { method: "GET" }, config)
}

export async function updateCampaignSteps(
  id: string,
  steps: readonly CampaignStepDto[],
  config: CampaignsClientConfig = {},
): Promise<CampaignsApiResponse<{
  campaign: CampaignDto
  steps: CampaignStepDto[]
  audience: AudienceMemberDto[]
  metrics: CampaignMetricsDto
  trend: CampaignTrendPointDto[]
  execution: CampaignExecutionDto
}>> {
  return requestCampaignsApi(`/api/v1/campaigns/${encodeURIComponent(id)}/steps`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      steps: steps.map(({ id: stepId, dayOffset, channel, subject, body }) => ({
        id: stepId,
        dayOffset,
        channel,
        subject,
        body,
      })),
    }),
  }, config)
}

export async function updateCampaignPacing(id: string, settings: { dailyLimit: number; minDelayMinutes: number; timezone: string }, config: CampaignsClientConfig = {}): Promise<CampaignsApiResponse<{ campaign: CampaignDto }>> {
  return requestCampaignsApi(`/api/v1/campaigns/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) }, config)
}

export async function updateCampaignStatus(
  id: string,
  status: CampaignStatus,
  pauseReason?: string,
  config: CampaignsClientConfig = {},
): Promise<CampaignsApiResponse<{ campaign: CampaignDto }>> {
  return requestCampaignsApi(`/api/v1/campaigns/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status, ...(pauseReason !== undefined ? { pauseReason } : {}) }),
  }, config)
}

export async function listCampaignReviews(
  id: string,
  config: CampaignsClientConfig = {},
): Promise<CampaignsApiResponse<{ items: ReviewItemDto[] }>> {
  return requestCampaignsApi(`/api/v1/campaigns/${encodeURIComponent(id)}/reviews`, { method: "GET" }, config)
}

/**
 * Materializes the campaign's first-round content into the Agent-center
 * review queue (Conversation + pending-approval Message rows). Idempotent;
 * the wizard calls this right after createCampaign so content is authorizable.
 */
export async function materializeCampaign(
  id: string,
  config: CampaignsClientConfig = {},
): Promise<CampaignsApiResponse<{ created: number; alreadyDone: number; skipped: number }>> {
  const response = await requestCampaignsApi<{ created: number; alreadyDone: number; skipped: number }>(`/api/v1/campaigns/${encodeURIComponent(id)}/materialize`, {
    method: "POST",
  }, config)
  if (response.ok) notifyCampaignReviewsChanged()
  return response
}

export async function approveCampaignReview(
  messageId: string,
  config: CampaignsClientConfig = {},
): Promise<CampaignsApiResponse<{ approved?: boolean; sent?: boolean; status?: "sent" | "queued"; nextAttemptAt?: string; reason?: string }>> {
  const response = await requestCampaignsApi<{ approved?: boolean; sent?: boolean; status?: "sent" | "queued"; nextAttemptAt?: string; reason?: string }>(`/api/v1/campaigns/reviews/${encodeURIComponent(messageId)}/approve`, {
    method: "POST",
  }, config)
  if (response.ok) notifyCampaignReviewsChanged()
  return response
}

export interface CampaignStartBlockerDto {
  code: string
  message: string
  leadIds?: string[]
  stepIds?: string[]
}

export async function startCampaign(
  id: string,
  config: CampaignsClientConfig = {},
): Promise<CampaignsApiResponse<{ campaign: CampaignDto; scheduled: number; alreadyDone: number; blockers?: CampaignStartBlockerDto[] }>> {
  const response = await requestCampaignsApi<{ campaign: CampaignDto; scheduled: number; alreadyDone: number; blockers?: CampaignStartBlockerDto[] }>(`/api/v1/campaigns/${encodeURIComponent(id)}/start`, { method: "POST" }, config)
  if (response.ok) notifyCampaignReviewsChanged()
  return response
}

export async function rejectCampaignReview(
  messageId: string,
  config: CampaignsClientConfig = {},
): Promise<CampaignsApiResponse<Record<string, never>>> {
  const response = await requestCampaignsApi<Record<string, never>>(`/api/v1/campaigns/reviews/${encodeURIComponent(messageId)}/reject`, {
    method: "POST",
  }, config)
  if (response.ok) notifyCampaignReviewsChanged()
  return response
}

async function requestCampaignsApi<T extends Record<string, unknown>>(
  path: string,
  init: RequestInit,
  config: CampaignsClientConfig,
): Promise<CampaignsApiResponse<T>> {
  const requestFetch = config.fetch ?? fetch
  try {
    const response = await requestFetch(`${normalizeCampaignsApiBaseUrl(config.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL)}${path}`, {
      ...init,
      signal: config.signal ?? init.signal,
    })
    const body = await response.json().catch(() => ({
      ok: false,
      error: markLocalError({
        category: "malformed_provider_response",
        message: "开发任务接口返回了无法识别的响应。",
        retryable: false,
      }, { key: 'campaigns.malformedResponse' }),
    }))
    return body as CampaignsApiResponse<T>
  } catch {
    return {
      ok: false,
      error: markLocalError({
        category: "network_error",
        message: "无法连接开发任务服务，请确认服务正在运行后重试。",
        retryable: true,
      }, { key: 'campaigns.serviceUnavailableDetailed' }),
    } as CampaignsApiResponse<T>
  }
}
