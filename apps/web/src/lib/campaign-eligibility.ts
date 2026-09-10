import { isValidEmailAddress } from './email/email-address'

export type CampaignEmailEligibilityReason = 'missing_email' | 'malformed_email' | 'known_invalid_email'

export type CampaignEmailVerification = 'verified' | 'unverified'

export interface CampaignEmailEligibility {
  eligible: boolean
  reason: CampaignEmailEligibilityReason | null
  verification: CampaignEmailVerification
}

/**
 * Email campaign entry needs an actual, well-formed recipient identity. A
 * company score, contact name, or another channel's URL cannot stand in for it.
 * Verification is reported separately because the current lead shape uses a
 * boolean and cannot distinguish an unknown check from a confirmed failure.
 */
export function evaluateCampaignEmailEligibility(input: {
  email: string | null | undefined
  verified: boolean | null | undefined
  knownInvalid?: boolean
}): CampaignEmailEligibility {
  const email = input.email?.trim() ?? ''
  const verification = input.verified === true ? 'verified' : 'unverified'
  if (!email) return { eligible: false, reason: 'missing_email', verification }
  if (!isValidEmailAddress(email)) return { eligible: false, reason: 'malformed_email', verification }
  if (input.knownInvalid === true) return { eligible: false, reason: 'known_invalid_email', verification }
  return { eligible: true, reason: null, verification }
}
