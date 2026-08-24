import type { LeadDetail, LeadListResponse } from '@aivoya/contracts'
import { describe, expect, it, vi } from 'vitest'
import { loadLeadPage } from './lead-api.js'

const leadId = '10000000-0000-4000-8000-000000000001'
const page: LeadListResponse = {
  items: [{
    id: leadId,
    displayName: 'Example GmbH',
    companyRoles: ['buyer'],
    primaryDomain: 'example.de',
    websiteUrl: 'https://example.de',
    country: 'DE', region: 'Baden-Württemberg', city: 'Stuttgart',
    contactCount: 1, sourceCount: 1, evidenceCount: 2,
    updatedAt: '2026-08-12T08:00:00.000Z',
  }],
  nextCursor: null,
}

describe('official Web lead adapter', () => {
  it('reads the leadId deep link and selects the imported lead', async () => {
    const detail = { ...page.items[0], contacts: [], sources: [], evidence: [] } as unknown as LeadDetail
    const api = {
      listLeads: vi.fn(async () => page),
      getLead: vi.fn(async () => detail),
    }

    const state = await loadLeadPage(api, new URLSearchParams(`leadId=${leadId}`))

    expect(state.selectedLeadId).toBe(leadId)
    expect(state.selectedLead).toEqual(detail)
    expect(api.getLead).toHaveBeenCalledWith(leadId)
  })
})
