import { ApiError, createApiClient, createLeadApi, type LeadApi } from '@aivoya/api-client'
import type { LeadDetail, LeadListResponse } from '@aivoya/contracts'

export type LeadPageApi = Pick<LeadApi, 'listLeads' | 'getLead'>

export interface LeadPageState {
  readonly page: LeadListResponse
  readonly selectedLeadId: string | null
  readonly selectedLead: LeadDetail | null
  readonly selectedLeadNotFound: boolean
}

export function createWebLeadApi(apiBaseUrl: string | undefined): LeadPageApi {
  const origin = apiBaseUrl?.trim().replace(/\/+$/u, '') ?? ''
  const baseUrl = origin.endsWith('/api/v1') ? origin : `${origin}/api/v1`
  return createLeadApi(createApiClient({ baseUrl }))
}

export async function loadLeadPage(api: LeadPageApi, search: URLSearchParams): Promise<LeadPageState> {
  const items: LeadListResponse['items'] = []
  let cursor: string | undefined
  do {
    const page = await api.listLeads({ limit: 100, ...(cursor ? { cursor } : {}) })
    items.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor && items.length < 10_000)

  const selectedLeadId = validUuid(search.get('leadId'))
  let selectedLead: LeadDetail | null = null
  let selectedLeadNotFound = false
  if (selectedLeadId) {
    try {
      selectedLead = await api.getLead(selectedLeadId)
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) throw error
      selectedLeadNotFound = true
    }
  }

  return {
    page: { items, nextCursor: cursor ?? null },
    selectedLeadId,
    selectedLead,
    selectedLeadNotFound,
  }
}

function validUuid(value: string | null): string | null {
  return value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
    ? value
    : null
}
