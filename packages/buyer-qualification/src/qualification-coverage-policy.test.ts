import { describe, expect, it } from 'vitest'

import {
  QUALIFICATION_V22_COVERAGE_POLICY,
  qualificationCoveragePolicyFingerprint,
} from './qualification-coverage-policy.js'

describe('Qualification V2.2 inactive coverage policy', () => {
  it('keeps decision certainty thresholds versioned without activating them in V2.1', () => {
    expect(QUALIFICATION_V22_COVERAGE_POLICY).toEqual({
      version: 'qualification-coverage-policy/2.2.0',
      activation: 'INACTIVE_SHADOW_CONFIGURATION',
      minimumOverallCoverage: {
        QUALIFIED_COMPANY: 70,
        OUTREACH_READY: 80,
        PRIORITY: 90,
      },
    })
    expect(qualificationCoveragePolicyFingerprint(QUALIFICATION_V22_COVERAGE_POLICY))
      .toMatch(/^[a-f0-9]{64}$/)
  })
})
