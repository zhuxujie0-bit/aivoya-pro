import { describe, expect, it, vi } from 'vitest'
import { ApolloOrganizationLiveDiscoveryProvider } from './apollo-organization-live-discovery-provider.js'

describe('ApolloOrganizationLiveDiscoveryProvider', () => {
  it('returns organization drafts without people or contact fields', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ organizations: [{ id: 'org-1', name: 'Acme', website_url: 'https://acme.test', email: 'do-not-return', phone: 'do-not-return' }], credits: 3 }), { status: 200 }))
    const provider = new ApolloOrganizationLiveDiscoveryProvider({ apiKey: 'test-key', endpoint: 'https://apollo.test/search', fetch, now: () => '2026-08-10T08:01:00.000Z' })
    const result = await provider.execute({ tenantId: 'tenant-a', providerRequestId: 'apollo-1', requestFingerprint: 'a'.repeat(64), requestedAt: '2026-08-10T08:00:00.000Z', request: { q_organization_keyword_tags: ['hvac'] } })
    expect(result).toMatchObject({ state: 'COMPLETED', payload: { organizations: [{ id: 'org-1', name: 'Acme', website_url: 'https://acme.test' }], credits: 3 } })
    expect(JSON.stringify(result)).not.toContain('do-not-return')
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', headers: expect.objectContaining({ 'X-Api-Key': 'test-key' }) })
  })

  it('omits absent optional organization fields before canonical normalization', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      organizations: [{ id: 'org-minimal', name: 'Minimal Apollo Organization', website_url: 'https://minimal.example' }],
    }), { status: 200 }))
    const provider = new ApolloOrganizationLiveDiscoveryProvider({ apiKey: 'test-key', endpoint: 'https://apollo.test/search', fetch })

    const result = await provider.execute({
      tenantId: 'tenant-a', providerRequestId: 'apollo-1', requestFingerprint: 'a'.repeat(64), requestedAt: '2026-08-10T08:00:00.000Z',
      request: { q_organization_keyword_tags: ['hvac'] },
    })

    expect(result).toMatchObject({
      state: 'COMPLETED',
      payload: { organizations: [{ id: 'org-minimal', name: 'Minimal Apollo Organization', website_url: 'https://minimal.example' }] },
    })
    if (result.state !== 'COMPLETED' || !('organizations' in result.payload)) throw new Error('expected normalized Apollo result')
    expect(Object.keys(result.payload.organizations[0]!).sort()).toEqual([
      'id', 'name', 'website_url',
    ])
  })

  it.each([
    { q_organization_keyword_tags: ['hvac'], page: 0 },
    { q_organization_keyword_tags: ['hvac'], per_page: 101 },
    { q_organization_keyword_tags: ['hvac'], organization_locations: [3] },
    { q_organization_keyword_tags: ['hvac'], api_token: 'secret' },
  ])('rejects malformed or credential-shaped optional request fields', async (request) => {
    const fetch = vi.fn()
    const provider = new ApolloOrganizationLiveDiscoveryProvider({ apiKey: 'test-key', endpoint: 'https://apollo.test/search', fetch })
    await expect(provider.execute({ tenantId: 'tenant-a', providerRequestId: 'apollo-1', requestFingerprint: 'a'.repeat(64), requestedAt: '2026-08-10T08:00:00.000Z', request })).rejects.toMatchObject({ code: 'PROVIDER_REQUEST_INVALID' })
    expect(fetch).not.toHaveBeenCalled()
  })
})
