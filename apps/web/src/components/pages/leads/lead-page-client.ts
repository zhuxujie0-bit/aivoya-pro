import type { LeadPageMeta, LeadPageQuery } from './pagination'
import { serializeLeadPageQuery } from './pagination'
import { normalizeTask3ApiBaseUrl, type LeadPoolSummaryDto, type Task3ApiResponse, type Task3ClientConfig } from '@/lib/search-leads/client'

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
    error: { category: 'malformed_provider_response', message: '分页线索接口返回了非 JSON 响应。' },
  }))
  return body as Task3ApiResponse<Task3LeadPageResponse>
}
