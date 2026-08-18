import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'
import type { ApprovedClaim, ApprovedClaimLibrary } from '@aivoya/contracts'

import {
  resolveUsableClaims,
  verifyClaimWording,
  type ClaimEvidenceRecord,
} from './approved-claim-library.js'

const TENANT = '11111111-1111-4111-8111-111111111111'
const PRODUCT = 'product-1'
const NOW = '2026-08-17T00:00:00.000Z'

function fingerprint(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function claim(overrides: Partial<ApprovedClaim> = {}): ApprovedClaim {
  const text = (overrides.text ?? 'Certified to ISO 9001 since 2019.') as string
  return {
    schemaVersion: 'approved-claim/v1',
    id: 'claim-iso',
    tenantId: TENANT,
    productId: PRODUCT,
    text,
    textFingerprint: fingerprint(text),
    scope: 'certification',
    status: 'approved',
    approval: {
      reviewRecordId: 'review-1',
      approvedBy: '22222222-2222-4222-8222-222222222222',
      approvedAt: '2026-01-01T00:00:00.000Z',
    },
    validFrom: '2026-01-01T00:00:00.000Z',
    validUntil: '2027-01-01T00:00:00.000Z',
    supportingEvidenceIds: ['evidence-iso'],
    ...overrides,
  } as ApprovedClaim
}

function library(claims: ApprovedClaim[]): ApprovedClaimLibrary {
  return { schemaVersion: 'approved-claim-library/v1', tenantId: TENANT, productId: PRODUCT, claims }
}

function evidence(overrides: Partial<ClaimEvidenceRecord> = {}): ClaimEvidenceRecord[] {
  return [{ id: 'evidence-iso', expiresAt: '2027-06-01T00:00:00.000Z', ...overrides }]
}

function resolve(input: {
  claims?: ApprovedClaim[]
  requested?: string[]
  evidence?: ClaimEvidenceRecord[]
  asOf?: string
} = {}) {
  return resolveUsableClaims({
    library: library(input.claims ?? [claim()]),
    requestedClaimIds: input.requested ?? ['claim-iso'],
    evidence: input.evidence ?? evidence(),
    asOf: input.asOf ?? NOW,
    tenantId: TENANT,
    productId: PRODUCT,
  })
}

describe('an approval is a window, not a permanent licence', () => {
  it('lets a claim through while its window is open', () => {
    const resolved = resolve()
    expect(resolved.usable.map((entry) => entry.claim.id)).toEqual(['claim-iso'])
    expect(resolved.unusable).toEqual([])
  })

  it('refuses a claim whose approval window closed before the moment being run', () => {
    // The exact hole this library exists to close: a claim whose approval lapsed a year ago still
    // read as usable because only its status field was ever consulted.
    const resolved = resolve({
      claims: [claim({ validFrom: '2024-01-01T00:00:00.000Z', validUntil: '2025-01-01T00:00:00.000Z' })],
    })
    expect(resolved.usable).toEqual([])
    expect(resolved.unusable[0]!.reasonCode).toBe('APPROVAL_WINDOW_CLOSED')
  })

  it('refuses a claim whose window has not opened yet', () => {
    const resolved = resolve({
      claims: [claim({ validFrom: '2026-12-01T00:00:00.000Z', validUntil: '2027-12-01T00:00:00.000Z' })],
    })
    expect(resolved.unusable[0]!.reasonCode).toBe('APPROVAL_NOT_YET_IN_EFFECT')
  })

  it('treats the closing instant as outside the window', () => {
    const resolved = resolve({ claims: [claim({ validUntil: NOW })] })
    expect(resolved.unusable[0]!.reasonCode).toBe('APPROVAL_WINDOW_CLOSED')
  })

  it('refuses a revoked claim and a superseded one, each by name', () => {
    const revoked = resolve({ claims: [claim({ status: 'revoked' })] })
    expect(revoked.unusable[0]!.reasonCode).toBe('REVOKED')
    const superseded = resolve({
      claims: [claim({ status: 'superseded', supersededBy: 'claim-iso-2' })],
    })
    expect(superseded.unusable[0]!.reasonCode).toBe('SUPERSEDED')
    expect(superseded.unusable[0]!.detail).toContain('claim-iso-2')
  })
})

describe('the evidence behind the wording has to still hold', () => {
  it('refuses a claim whose supporting evidence has expired by the moment being run', () => {
    const resolved = resolve({ evidence: [{ id: 'evidence-iso', expiresAt: '2025-01-01T00:00:00.000Z' }] })
    expect(resolved.unusable[0]!.reasonCode).toBe('SUPPORTING_EVIDENCE_EXPIRED')
  })

  it('refuses a claim whose supporting evidence was not supplied at all', () => {
    // Not supplied means not checkable, and "could not check" must never read as "checked and fine".
    const resolved = resolve({ evidence: [] })
    expect(resolved.unusable[0]!.reasonCode).toBe('SUPPORTING_EVIDENCE_MISSING')
  })

  it('accepts supporting evidence that carries no expiry', () => {
    const resolved = resolve({ evidence: [{ id: 'evidence-iso' }] })
    expect(resolved.usable).toHaveLength(1)
  })

  it.each(['not-a-date', '', '2026-08-17T01:00:00'])('refuses an unreadable or timezone-free evidence expiry: %j', (expiresAt) => {
    const resolved = resolve({ evidence: [{ id: 'evidence-iso', expiresAt }] })
    expect(resolved.usable).toEqual([])
    expect(resolved.unusable[0]!.reasonCode).toBe('SUPPORTING_EVIDENCE_INVALID')
  })

  it('accepts a valid evidence expiry with an explicit offset deterministically', () => {
    const resolved = resolve({ evidence: [{ id: 'evidence-iso', expiresAt: '2026-08-17T09:00:00+08:00' }] })
    expect(resolved.usable).toHaveLength(1)
  })
})

describe('malformed approvals fail closed even when a caller bypasses the schema', () => {
  it.each([
    { validFrom: 'not-a-date' },
    { validUntil: 'also-not-a-date' },
    { validFrom: '2026-08-17T01:00:00', validUntil: '2027-01-01T00:00:00.000Z' },
  ])('refuses an invalid approval window: %j', (overrides) => {
    const resolved = resolve({ claims: [claim(overrides)] })
    expect(resolved.usable).toEqual([])
    expect(resolved.unusable[0]!.reasonCode).toBe('INVALID_APPROVAL_WINDOW')
  })

  it('refuses wording whose fingerprint does not describe the stored text', () => {
    const resolved = resolve({ claims: [{ ...claim(), textFingerprint: fingerprint('something else') }] })
    expect(resolved.usable).toEqual([])
    expect(resolved.unusable[0]!.reasonCode).toBe('INVALID_WORDING_FINGERPRINT')
  })
})

describe('scope and ownership', () => {
  it('refuses a requested claim that is not in the library', () => {
    const resolved = resolve({ requested: ['claim-iso', 'claim-invented'] })
    const missing = resolved.unusable.find((entry) => entry.claimId === 'claim-invented')
    expect(missing?.reasonCode).toBe('NOT_IN_LIBRARY')
    expect(resolved.usable).toHaveLength(1)
  })

  it('refuses a claim belonging to another tenant even when the library hands it over', () => {
    const foreign = claim({ id: 'claim-foreign', tenantId: '33333333-3333-4333-8333-333333333333' })
    const resolved = resolveUsableClaims({
      library: { ...library([claim(), foreign]), claims: [claim(), foreign] },
      requestedClaimIds: ['claim-foreign'],
      evidence: evidence(),
      asOf: NOW,
      tenantId: TENANT,
      productId: PRODUCT,
    })
    expect(resolved.unusable[0]!.reasonCode).toBe('WRONG_TENANT')
  })

  it('refuses a claim about a different product', () => {
    const other = claim({ id: 'claim-other', productId: 'product-2' })
    const resolved = resolveUsableClaims({
      library: { ...library([other]), claims: [other] },
      requestedClaimIds: ['claim-other'],
      evidence: evidence(),
      asOf: NOW,
      tenantId: TENANT,
      productId: PRODUCT,
    })
    expect(resolved.unusable[0]!.reasonCode).toBe('WRONG_PRODUCT')
  })

  it('can narrow to the kind of thing being said', () => {
    const capacity = claim({ id: 'claim-capacity', scope: 'capacity', text: 'We ship 40,000 units a month.' })
    const resolved = resolveUsableClaims({
      library: library([claim(), capacity]),
      requestedClaimIds: ['claim-iso', 'claim-capacity'],
      evidence: [...evidence(), { id: 'evidence-iso' }],
      asOf: NOW,
      tenantId: TENANT,
      productId: PRODUCT,
      scopes: ['certification'],
    })
    expect(resolved.usable.map((entry) => entry.claim.id)).toEqual(['claim-iso'])
  })
})

describe('the wording sent must be the wording approved', () => {
  it('accepts the approved wording exactly', () => {
    const approved = claim()
    expect(verifyClaimWording({ claim: approved, text: approved.text })).toEqual({ matches: true })
  })

  it('rejects a single changed character', () => {
    const approved = claim()
    const verdict = verifyClaimWording({ claim: approved, text: approved.text.replace('2019', '2018') })
    expect(verdict.matches).toBe(false)
  })

  it('rejects a difference that is only whitespace', () => {
    // "Almost the same" is a rewrite. Approval was given to one string, not to a family of them.
    const approved = claim()
    expect(verifyClaimWording({ claim: approved, text: `${approved.text} ` }).matches).toBe(false)
    expect(verifyClaimWording({ claim: approved, text: approved.text.replace(' ', '  ') }).matches).toBe(false)
  })

  it('rejects wording whose stored fingerprint does not describe its own text', () => {
    // A claim that fingerprints something other than what it says cannot vouch for anything.
    const tampered = { ...claim(), text: 'Certified to ISO 14001 since 2019.' }
    expect(verifyClaimWording({ claim: tampered, text: tampered.text }).matches).toBe(false)
  })
})

describe('determinism', () => {
  it('returns the same answer for the same question', () => {
    expect(resolve()).toEqual(resolve())
  })

  it('does not depend on the order the claims were requested in', () => {
    const capacity = claim({ id: 'claim-capacity', scope: 'capacity', text: 'We ship 40,000 units a month.' })
    const shared = { library: library([claim(), capacity]), evidence: [...evidence(), { id: 'evidence-iso' }], asOf: NOW, tenantId: TENANT, productId: PRODUCT }
    const forward = resolveUsableClaims({ ...shared, requestedClaimIds: ['claim-iso', 'claim-capacity'] })
    const reversed = resolveUsableClaims({ ...shared, requestedClaimIds: ['claim-capacity', 'claim-iso'] })
    expect(reversed.usable.map((entry) => entry.claim.id)).toEqual(forward.usable.map((entry) => entry.claim.id))
  })
})
