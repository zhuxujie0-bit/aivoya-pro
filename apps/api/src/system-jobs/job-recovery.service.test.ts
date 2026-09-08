import { describe, expect, it } from 'vitest'

import { jobRetryQuotaSpec } from './job-recovery.service.js'

describe('jobRetryQuotaSpec', () => {
  it('pins a manual retry to the entitlement, period, and amount of its recorded reservation', () => {
    expect(jobRetryQuotaSpec('product.prepare-evidence.v2', {
      action: 'RESERVE',
      amount: 1n,
      bucket: { entitlementKey: 'product.parse', periodKey: '2026-08' },
    })).toEqual({ entitlementKey: 'product.parse', periodKey: '2026-08', amount: 1n })
  })

  it('does not invent a new bucket for a production job with no recorded reservation', () => {
    let thrown: unknown
    try {
      jobRetryQuotaSpec('content.asset.workflow.v1', null)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toMatchObject({ response: { code: 'JOB_QUOTA_RESERVATION_NOT_FOUND' } })
  })
})
