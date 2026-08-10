import { describe, expect, it } from 'vitest'
import { evidenceWeightedProductFitResultSchema } from '../index.js'

describe('evidence weighted product fit contracts', () => {
  it('keeps qualification strength, coverage, confidence, and UNKNOWN separate', () => {
    const result = evidenceWeightedProductFitResultSchema.parse({
      modelVersion: 'evidence-weighted-product-fit/v1', modelFingerprint: 'a'.repeat(64), inputFingerprint: 'b'.repeat(64),
      tenantId: 'tenant-a', productId: 'product-a', companyId: 'company-a', evaluatedAt: '2026-08-07T08:00:00.000Z',
      qualificationStrength: 100, evidenceCoverage: 50, evidenceConfidence: 95,
      criteria: [{ key: 'PRODUCT_IDENTITY', weight: 30, state: 'OBSERVED', strength: 100, coverage: 100, confidence: 95, evidenceRefs: ['ev-1'], reason: 'Exact.' },
        { key: 'HS_COMPATIBILITY', weight: 20, state: 'UNKNOWN', strength: null, coverage: 0, confidence: 0, evidenceRefs: [], reason: 'Missing.' }],
      evidenceGaps: ['HS_COMPATIBILITY'], hardMismatchCriteria: [], warnings: [],
    })
    expect(result.qualificationStrength).toBe(100)
    expect(result.evidenceCoverage).toBe(50)
  })
})
