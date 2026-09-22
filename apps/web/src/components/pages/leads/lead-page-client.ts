import type { LeadPageMeta, LeadPageQuery } from './pagination'
import { serializeLeadPageQuery } from './pagination'
import { normalizeTask3ApiBaseUrl, type LeadPoolSummaryDto, type Task3ApiResponse, type Task3ClientConfig } from '@/lib/search-leads/client'
import { originalText, type TranslationKey } from '@/i18n/types'

const LOCAL_ERROR = Symbol('lead-page-local-error')

interface LocalLeadPageError {
  category: string
  message: string
  [LOCAL_ERROR]: TranslationKey
}

export interface LeadPageFacets {
  countries: string[]
}

export interface Task3LeadPageResponse extends Record<string, unknown> {
  leads: unknown[]
  page: LeadPageMeta
  summary: LeadPoolSummaryDto
  facets: LeadPageFacets
}

/**
 * Frontend contract for GET /api/v1/leads/page. Kept separate from the legacy
 * client so the backend pagination implementation can land independently.
 */
/**
 * 单独取全库统计。
 *
 * 与列表分开是有意的：统计要全表扫描并对每行做三次 EXISTS 子查询，成本比"取 20 行"高一个
 * 数量级。捎带在列表响应里会让整个页面等它——而用户此刻要看的是行，不是那几个数字。
 * 见 server/search-leads/routes.ts 里 handleListLeadPage 的说明。
 */
export async function fetchLeadPoolSummary(
  query: LeadPageQuery,
  config: Task3ClientConfig = {},
): Promise<LeadPoolSummaryDto | null> {
  const requestFetch = config.fetch ?? fetch
  try {
    const response = await requestFetch(`${normalizeTask3ApiBaseUrl(config.apiBaseUrl)}/api/v1/leads/summary?${serializeLeadPageQuery(query)}`, {
      method: 'GET',
      signal: config.signal,
    })
    if (!response.ok) return null
    const body = await response.json().catch(() => null) as { ok?: boolean, summary?: LeadPoolSummaryDto } | null
    return body?.ok ? body.summary ?? null : null
  } catch {
    // 统计读不到不该影响列表：返回 null，调用方保持上一次的值或显示占位。
    return null
  }
}

export async function listTask3LeadPage(
  query: LeadPageQuery,
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<Task3LeadPageResponse>> {
  const requestFetch = config.fetch ?? fetch
  const response = await requestFetch(`${normalizeTask3ApiBaseUrl(config.apiBaseUrl)}/api/v1/leads/page?${serializeLeadPageQuery(query)}`, {
    method: 'GET',
    signal: config.signal,
  })
  const body = await response.json().catch(() => ({
    ok: false,
    error: {
      category: 'malformed_provider_response',
      message: originalText('分页客户接口返回了非 JSON 响应。'),
      [LOCAL_ERROR]: 'leads.malformedLeadPageResponse',
    } satisfies LocalLeadPageError,
  }))
  return body as Task3ApiResponse<Task3LeadPageResponse>
}

export function getLocalLeadPageErrorKey(error: unknown): TranslationKey | undefined {
  if (!error || typeof error !== 'object') return undefined
  return LOCAL_ERROR in error ? (error as LocalLeadPageError)[LOCAL_ERROR] : undefined
}
