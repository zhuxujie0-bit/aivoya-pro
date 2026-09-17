import { describe, expect, it } from 'vitest'
import { publicPricingCatalogSchema } from '@aivoya/contracts/pricing/public-catalog'

import { PricingController } from './pricing.controller.js'

describe('pricing HTTP contract', () => {
  it('serves the customer-safe pricing catalog with no internal cost fields', () => {
    const controller = new PricingController()
    const catalog = controller.catalog()

    expect(() => publicPricingCatalogSchema.parse(catalog)).not.toThrow()
    expect(catalog.plans.length).toBeGreaterThanOrEqual(4)
    expect(catalog.packs.length).toBeGreaterThanOrEqual(6)
    expect(JSON.stringify(catalog)).not.toContain('costRmb')
  })
})
