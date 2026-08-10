import { describe, expect, it } from 'vitest'

import {
  qualificationV21InputSchema,
  qualificationV21SignalSchema,
} from '../qualification-v2-1.js'

describe('Qualification V2.1 contracts', () => {
  it('represents UNKNOWN independently from an observed false value', () => {
    const unknown = qualificationV21SignalSchema.parse({
      state: 'UNKNOWN',
      evidenceIds: [],
      explanation: 'No structured certification record exists.',
      impact: 'HIGH',
      suggestedEvidenceType: 'structured_certification_record',
    })
    const confirmedNegative = qualificationV21SignalSchema.parse({
      state: 'OBSERVED',
      value: 0,
      evidenceIds: ['ev-certification'],
      explanation: 'The structured certification register confirms the requirement is not met.',
      impact: 'HIGH',
    })

    expect(unknown.value).toBeUndefined()
    expect(confirmedNegative.value).toBe(0)
    expect(unknown.state).not.toBe(confirmedNegative.state)
  })

  it('rejects an observed fact without a numeric value', () => {
    expect(() => qualificationV21SignalSchema.parse({
      state: 'OBSERVED',
      evidenceIds: ['ev-a'],
      explanation: 'Incomplete observed fact.',
      impact: 'MEDIUM',
    })).toThrow()
  })

  it('requires version and fingerprint bindings on scoring input', () => {
    const result = qualificationV21InputSchema.safeParse({
      tenantId: 'tenant-a',
      companyId: 'company-a',
      productId: 'product-a',
      productQualificationProfileVersion: '2.1.0',
      evaluatedAt: '2026-08-07T00:00:00.000Z',
      evidence: [],
      signals: {},
    })

    expect(result.success).toBe(false)
  })
})
