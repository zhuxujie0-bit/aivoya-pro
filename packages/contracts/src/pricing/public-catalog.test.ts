import { describe, expect, it } from 'vitest'

import { CREDIT_DISPLAY_ORDER, CREDIT_KEYS, PACKS, PLANS, UNLIMITED } from './catalog.js'
import { publicPricingCatalogSchema, toPublicPricingCatalog } from './public-catalog.js'

describe('toPublicPricingCatalog', () => {
  it('returns every plan, credit, and pack and validates against the schema', () => {
    const catalog = toPublicPricingCatalog()

    expect(catalog.plans).toHaveLength(Object.keys(PLANS).length)
    expect(catalog.packs).toHaveLength(PACKS.length)
    expect(catalog.credits).toHaveLength(CREDIT_KEYS.length)
    expect(catalog.unlimited).toBe(UNLIMITED)
    // credits are emitted in display order for consistent UI rendering
    expect(catalog.credits.map((c) => c.key)).toEqual([...CREDIT_DISPLAY_ORDER])

    expect(() => publicPricingCatalogSchema.parse(catalog)).not.toThrow()
  })

  it('never exposes the internal costRmb margin field', () => {
    const catalog = toPublicPricingCatalog()

    for (const credit of catalog.credits) {
      expect(credit).not.toHaveProperty('costRmb')
    }
    // Belt-and-braces: costRmb must not appear anywhere in the serialized payload.
    expect(JSON.stringify(catalog)).not.toContain('costRmb')
  })
})
