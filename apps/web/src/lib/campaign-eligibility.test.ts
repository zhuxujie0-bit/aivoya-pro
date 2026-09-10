import { describe, expect, it } from 'vitest'

import { evaluateCampaignEmailEligibility } from './campaign-eligibility'

describe('evaluateCampaignEmailEligibility', () => {
  it('requires an email address before entering an email campaign', () => {
    expect(evaluateCampaignEmailEligibility({ email: null, verified: false })).toEqual({
      eligible: false,
      reason: 'missing_email',
      verification: 'unverified',
    })
  })

  it('rejects malformed and explicitly invalid addresses', () => {
    expect(evaluateCampaignEmailEligibility({ email: 'buyer.example.com', verified: true })).toEqual({
      eligible: false,
      reason: 'malformed_email',
      verification: 'verified',
    })
    expect(evaluateCampaignEmailEligibility({ email: 'buyer@example.com', verified: false, knownInvalid: true })).toEqual({
      eligible: false,
      reason: 'known_invalid_email',
      verification: 'unverified',
    })
  })

  it('allows a valid but unverified address while preserving its unknown state', () => {
    expect(evaluateCampaignEmailEligibility({ email: 'buyer@example.com', verified: false })).toEqual({
      eligible: true,
      reason: null,
      verification: 'unverified',
    })
  })

  it('accepts a syntactically valid, verified email target', () => {
    expect(evaluateCampaignEmailEligibility({ email: ' Buyer@Example.com ', verified: true })).toEqual({
      eligible: true,
      reason: null,
      verification: 'verified',
    })
  })
})
