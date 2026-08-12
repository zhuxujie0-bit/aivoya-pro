import { describe, expect, it } from 'vitest'
import {
  BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY,
  BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY,
  BUYER_DISCOVERY_RUN_QUOTA_AMOUNT,
  buyerDiscoveryHourPeriodKey,
  buyerDiscoveryMonthPeriodKey,
  buyerDiscoveryRateLimitOperationKeys,
} from './job-quota.js'

describe('buyer discovery quota helpers', () => {
  it('defines the discovery entitlement keys and one-run quota amount', () => {
    expect(BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY).toBe('buyer.discovery.runs')
    expect(BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY).toBe('buyer.discovery.provider_requests')
    expect(BUYER_DISCOVERY_RUN_QUOTA_AMOUNT).toBe(1n)
  })

  it('derives a UTC month period key', () => {
    expect(buyerDiscoveryMonthPeriodKey(new Date('2026-12-31T23:59:59.999Z'))).toBe('2026-12')
  })

  it('derives a UTC hour period key', () => {
    expect(buyerDiscoveryHourPeriodKey(new Date('2027-01-01T00:00:00.000Z'))).toBe('2027-01-01T00')
  })

  it('rejects invalid dates before a period key can be used', () => {
    expect(() => buyerDiscoveryMonthPeriodKey(new Date('invalid'))).toThrow()
    expect(() => buyerDiscoveryHourPeriodKey(new Date('invalid'))).toThrow()
  })

  it('derives bounded deterministic operation identities for a UUID job', () => {
    const keys = buyerDiscoveryRateLimitOperationKeys('11111111-1111-4111-8111-111111111111')

    expect(keys).toEqual({
      reserve: 'job:11111111-1111-4111-8111-111111111111:g0:discovery-rate:reserve',
      commit: 'job:11111111-1111-4111-8111-111111111111:g0:discovery-rate:commit',
    })
    expect(keys.reserve.length).toBeLessThanOrEqual(128)
    expect(keys.commit.length).toBeLessThanOrEqual(128)
  })
})
