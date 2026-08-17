import { createHash } from 'node:crypto'

import type {
  ApprovedClaim,
  ApprovedClaimLibrary,
  ApprovedClaimScope,
  ClaimUnusableReason,
} from '@aivoya/contracts'

/**
 * Deciding which approved wording may actually be used right now.
 *
 * Three Skills say they cite approved copy — the one that writes first contact, the one that checks
 * a claim before it goes out, and the one that writes a value hypothesis — and none of them had a
 * library to cite from. This is that library's reading side.
 *
 * The rule it enforces that nothing else did: an approval is a window. Reading only a claim's
 * status field means a claim whose approval lapsed a year ago still looks approved.
 */

/** Enough of an evidence record to date it. Any richer evidence shape satisfies this. */
export interface ClaimEvidenceRecord {
  id: string
  expiresAt?: string
}

export interface UsableClaim {
  claim: ApprovedClaim
  /** The supporting evidence that was present and still current at the moment asked about. */
  supportingEvidenceIds: string[]
}

export interface UnusableClaim {
  claimId: string
  reasonCode: ClaimUnusableReason
  detail: string
}

export interface ResolveUsableClaimsInput {
  library: ApprovedClaimLibrary
  requestedClaimIds: string[]
  evidence: readonly ClaimEvidenceRecord[]
  asOf: string
  tenantId: string
  productId: string
  /** When set, only claims asserting one of these kinds of thing come back. */
  scopes?: readonly ApprovedClaimScope[]
}

export interface ResolvedClaims {
  usable: UsableClaim[]
  unusable: UnusableClaim[]
}

export function resolveUsableClaims(input: ResolveUsableClaimsInput): ResolvedClaims {
  const at = Date.parse(input.asOf)
  if (Number.isNaN(at)) throw new TypeError('asOf must be a parsable timestamp')

  const claimsById = new Map(input.library.claims.map((claim) => [claim.id, claim]))
  const evidenceById = new Map(input.evidence.map((record) => [record.id, record]))
  const allowedScopes = input.scopes ? new Set(input.scopes) : undefined

  const usable: UsableClaim[] = []
  const unusable: UnusableClaim[] = []

  for (const claimId of [...new Set(input.requestedClaimIds)].sort(compareCodeUnits)) {
    const claim = claimsById.get(claimId)
    if (!claim) {
      unusable.push({ claimId, reasonCode: 'NOT_IN_LIBRARY', detail: 'No approved claim carries this identity.' })
      continue
    }

    // Ownership before anything else. A claim belonging elsewhere is not weak evidence, it is
    // someone else's approval.
    if (claim.tenantId !== input.tenantId) {
      unusable.push({ claimId, reasonCode: 'WRONG_TENANT', detail: 'This approval belongs to a different account.' })
      continue
    }
    if (claim.productId !== input.productId) {
      unusable.push({ claimId, reasonCode: 'WRONG_PRODUCT', detail: `This approval covers ${claim.productId}, not ${input.productId}.` })
      continue
    }

    if (allowedScopes && !allowedScopes.has(claim.scope)) continue

    if (claim.status === 'revoked') {
      unusable.push({ claimId, reasonCode: 'REVOKED', detail: 'This wording has been withdrawn.' })
      continue
    }
    if (claim.status === 'superseded') {
      unusable.push({ claimId, reasonCode: 'SUPERSEDED', detail: `Replaced by ${claim.supersededBy ?? 'a newer approval'}.` })
      continue
    }

    // The window itself, which is the whole reason this function exists.
    if (at < Date.parse(claim.validFrom)) {
      unusable.push({ claimId, reasonCode: 'APPROVAL_NOT_YET_IN_EFFECT', detail: `Approved from ${claim.validFrom}, which is later than the moment being run.` })
      continue
    }
    if (at >= Date.parse(claim.validUntil)) {
      unusable.push({ claimId, reasonCode: 'APPROVAL_WINDOW_CLOSED', detail: `Approval ran to ${claim.validUntil} and has lapsed.` })
      continue
    }

    const missing = claim.supportingEvidenceIds.filter((id) => !evidenceById.has(id))
    if (missing.length > 0) {
      // Absent evidence cannot be checked, and "could not check" must never be read as "checked".
      unusable.push({
        claimId,
        reasonCode: 'SUPPORTING_EVIDENCE_MISSING',
        detail: `Supporting evidence was not supplied: ${missing.sort(compareCodeUnits).join(', ')}.`,
      })
      continue
    }

    const expired = claim.supportingEvidenceIds.filter((id) => {
      const expiresAt = evidenceById.get(id)?.expiresAt
      return expiresAt !== undefined && at >= Date.parse(expiresAt)
    })
    if (expired.length > 0) {
      unusable.push({
        claimId,
        reasonCode: 'SUPPORTING_EVIDENCE_EXPIRED',
        detail: `Supporting evidence has lapsed: ${expired.sort(compareCodeUnits).join(', ')}.`,
      })
      continue
    }

    usable.push({ claim, supportingEvidenceIds: [...claim.supportingEvidenceIds].sort(compareCodeUnits) })
  }

  usable.sort((left, right) => compareCodeUnits(left.claim.id, right.claim.id))
  unusable.sort((left, right) => compareCodeUnits(left.claimId, right.claimId))
  return { usable, unusable }
}

export interface ClaimWordingVerdict {
  matches: boolean
  detail?: string
}

/**
 * Whether a sentence about to be sent is the approved wording — character for character.
 *
 * No normalising, no trimming, no collapsing of spaces. Approval was given to one string, and a
 * near-match is a rewrite that nobody approved. The claim's own fingerprint is recomputed first,
 * because a claim that fingerprints something other than what it says cannot vouch for anything.
 */
export function verifyClaimWording(input: { claim: ApprovedClaim; text: string }): ClaimWordingVerdict {
  const own = sha256(input.claim.text)
  if (own !== input.claim.textFingerprint) {
    return { matches: false, detail: 'The stored approval does not fingerprint its own wording.' }
  }
  if (input.text !== input.claim.text) {
    return { matches: false, detail: 'The wording differs from the approved text.' }
  }
  return { matches: true }
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}
