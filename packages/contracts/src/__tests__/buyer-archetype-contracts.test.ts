import { describe, expect, it } from 'vitest'
import { buyerArchetypeAssessmentSchema } from '../index.js'

describe('buyer archetype contracts', () => {
  it('distinguishes confirmed absence, unknown, stale, and contradiction', () => {
    for (const state of ['PRESENT', 'ABSENT', 'UNKNOWN', 'STALE', 'CONTRADICTED'] as const) {
      expect(buyerArchetypeAssessmentSchema.parse({ archetype: 'DISTRIBUTOR', state, confidence: state === 'UNKNOWN' ? null : 0.8, evidenceRefs: state === 'UNKNOWN' ? [] : ['ev-1'], reason: state }).state).toBe(state)
    }
  })
})
