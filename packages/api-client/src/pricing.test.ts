import { toPublicPricingCatalog } from '@aivoya/contracts/pricing/public-catalog'
import { describe, expect, it, vi } from 'vitest'

import { createApiClient } from './client.js'
import { createPricingClient } from './pricing.js'

describe('createPricingClient', () => {
  it('fetches and validates the pricing catalog from /pricing/catalog', async () => {
    const payload = toPublicPricingCatalog()
    const fetchImpl = vi.fn(async () => Response.json(payload))
    const client = createApiClient({ baseUrl: 'https://aivoya.szyqai.com/api/v1', fetchImpl })

    const catalog = await createPricingClient(client).catalog()

    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://aivoya.szyqai.com/api/v1/pricing/catalog')
    expect(catalog.plans).toHaveLength(payload.plans.length)
    expect(JSON.stringify(catalog)).not.toContain('costRmb')
  })
})
