import { describe, expect, it } from 'vitest'

import {
  opportunityValueRangeSchema,
  opportunityValueResultSchema,
} from '../index.js'

const observedZero = {
  metric: 'PROBABLE_ORDER_SIZE' as const,
  state: 'OBSERVED' as const,
  basis: { kind: 'QUANTITY' as const, unit: 'units' },
  lowerBound: 0,
  upperBound: 0,
  confidence: 0.99,
  evidenceRefs: ['ev-zero'],
  reason: 'The explicit order record was cancelled before any units were ordered.',
  limitations: [],
}

const unknown = (metric: 'ANNUAL_CATEGORY_DEMAND' | 'REPEAT_PURCHASE_FREQUENCY' | 'SELLER_ADDRESSABLE_SHARE') => ({
  metric,
  state: 'UNKNOWN' as const,
  evidenceRefs: [],
  reason: 'No structured range evidence is available.',
  limitations: ['No point estimate was synthesized.'],
})

describe('opportunity value contracts', () => {
  it('keeps a known zero range distinct from UNKNOWN and emits no point estimate', () => {
    const parsed = opportunityValueResultSchema.parse({
      modelVersion: 'opportunity-value/evidence-ranges-v1',
      modelFingerprint: 'a'.repeat(64),
      inputFingerprint: 'b'.repeat(64),
      tenantId: 'tenant-a',
      buyerCompanyId: 'buyer-a',
      productProfile: {
        productId: 'product-a',
        profileVersion: '3',
        profileFingerprint: 'c'.repeat(64),
      },
      evaluatedAt: '2026-08-10T00:00:00.000Z',
      ranges: {
        annualCategoryDemand: unknown('ANNUAL_CATEGORY_DEMAND'),
        probableOrderSize: observedZero,
        repeatPurchaseFrequency: unknown('REPEAT_PURCHASE_FREQUENCY'),
        sellerAddressableShare: unknown('SELLER_ADDRESSABLE_SHARE'),
      },
      evidenceGaps: [],
      warnings: [],
    })

    expect(parsed.ranges.probableOrderSize).toMatchObject({ lowerBound: 0, upperBound: 0 })
    expect(parsed.ranges.annualCategoryDemand.lowerBound).toBeUndefined()
    expect('estimate' in parsed.ranges.probableOrderSize).toBe(false)
  })

  it('requires deterministic derivation metadata for inferred ranges', () => {
    const result = opportunityValueRangeSchema.safeParse({
      ...observedZero,
      state: 'INFERRED',
    })

    expect(result.success).toBe(false)
  })

  it('rejects reversed ranges and ratios outside zero to one', () => {
    expect(opportunityValueRangeSchema.safeParse({
      ...observedZero,
      lowerBound: 10,
      upperBound: 5,
    }).success).toBe(false)

    expect(opportunityValueRangeSchema.safeParse({
      ...observedZero,
      metric: 'SELLER_ADDRESSABLE_SHARE',
      basis: { kind: 'RATIO' },
      lowerBound: 0.5,
      upperBound: 1.1,
    }).success).toBe(false)
  })

  it('requires currency for money and units for quantity or frequency', () => {
    expect(opportunityValueRangeSchema.safeParse({
      ...observedZero,
      basis: { kind: 'MONETARY' },
    }).success).toBe(false)

    expect(opportunityValueRangeSchema.safeParse({
      ...observedZero,
      basis: { kind: 'FREQUENCY' },
      metric: 'REPEAT_PURCHASE_FREQUENCY',
    }).success).toBe(false)
  })
})
