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
      message: originalText('分页线索接口返回了非 JSON 响应。'),
      [LOCAL_ERROR]: 'leads.malformedLeadPageResponse',
    } satisfies LocalLeadPageError,
  }))
  return body as Task3ApiResponse<Task3LeadPageResponse>
}

export function getLocalLeadPageErrorKey(error: unknown): TranslationKey | undefined {
  if (!error || typeof error !== 'object') return undefined
  return LOCAL_ERROR in error ? (error as LocalLeadPageError)[LOCAL_ERROR] : undefined
}
