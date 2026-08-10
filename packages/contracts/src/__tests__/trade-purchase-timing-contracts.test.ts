import { describe, expect, it } from 'vitest'

import { tradePurchaseTimingSignalSchema } from '../index.js'

describe('trade purchase timing contracts', () => {
  it('keeps UNKNOWN distinct from an evidence-backed negative', () => {
    expect(tradePurchaseTimingSignalSchema.parse({
      key: 'PURCHASE_ACCELERATION', status: 'UNKNOWN', evidenceRefs: [], reason: 'No baseline.', metrics: {},
    }).status).toBe('UNKNOWN')
    expect(tradePurchaseTimingSignalSchema.parse({
      key: 'RECENT_RELEVANT_IMPORT', status: 'NOT_DETECTED', evidenceRefs: ['shipment-1'], reason: 'Outside window.', metrics: {},
    }).status).toBe('NOT_DETECTED')
  })

  it('requires evidence for detected and not-detected conclusions', () => {
    expect(() => tradePurchaseTimingSignalSchema.parse({
      key: 'RECENT_RELEVANT_IMPORT', status: 'DETECTED', evidenceRefs: [], reason: 'Recent.', metrics: {},
    })).toThrow()
  })
})
