import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { approvedClaimLibrarySchema, approvedClaimSchema } from '../approved-claim.js'

const TENANT = '11111111-1111-4111-8111-111111111111'

function claim(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const text = (overrides.text as string) ?? 'Certified to ISO 9001 since 2019.'
  return {
    schemaVersion: 'approved-claim/v1',
    id: 'claim-iso',
    tenantId: TENANT,
    productId: 'product-1',
    text,
    textFingerprint: createHash('sha256').update(text).digest('hex'),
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
  }
}

describe('what the shape refuses to represent', () => {
  it('accepts a well-formed approval', () => {
    expect(approvedClaimSchema.safeParse(claim()).success).toBe(true)
  })

  it('preserves the exact approved wording, including edge whitespace', () => {
    const text = '  Padded wording.  '
    const parsed = approvedClaimSchema.parse(claim({ text }))
    expect(parsed.text).toBe(text)
  })

  it('refuses wording that contains only whitespace without rewriting it', () => {
    expect(approvedClaimSchema.safeParse(claim({ text: '   ' })).success).toBe(false)
  })

  it('has no way to express an approval that never expires', () => {
    // An open-ended approval is a permanent licence to keep saying something after the evidence
    // behind it has moved on. Renewal has to be a decision someone makes again.
    const withoutEnd = claim()
    delete withoutEnd.validUntil
    expect(approvedClaimSchema.safeParse(withoutEnd).success).toBe(false)
  })

  it('refuses a window with no width', () => {
    expect(approvedClaimSchema.safeParse(claim({ validUntil: '2026-01-01T00:00:00.000Z' })).success).toBe(false)
  })

  it('refuses a claim that is valid before anyone approved it', () => {
    expect(approvedClaimSchema.safeParse(claim({
      validFrom: '2025-01-01T00:00:00.000Z',
      validUntil: '2027-01-01T00:00:00.000Z',
    })).success).toBe(false)
  })

  it('refuses a claim with no supporting evidence', () => {
    // Wording with nothing behind it is a marketing sentence, not an approved claim.
    expect(approvedClaimSchema.safeParse(claim({ supportingEvidenceIds: [] })).success).toBe(false)
  })

  it('requires a superseded claim to name its successor, and forbids others from naming one', () => {
    expect(approvedClaimSchema.safeParse(claim({ status: 'superseded' })).success).toBe(false)
    expect(approvedClaimSchema.safeParse(claim({ status: 'superseded', supersededBy: 'claim-2' })).success).toBe(true)
    expect(approvedClaimSchema.safeParse(claim({ supersededBy: 'claim-2' })).success).toBe(false)
  })

  it('refuses a library holding a claim from another account or another product', () => {
    const base = { schemaVersion: 'approved-claim-library/v1', tenantId: TENANT, productId: 'product-1' }
    expect(approvedClaimLibrarySchema.safeParse({ ...base, claims: [claim()] }).success).toBe(true)
    expect(approvedClaimLibrarySchema.safeParse({
      ...base,
      claims: [claim({ tenantId: '33333333-3333-4333-8333-333333333333' })],
    }).success).toBe(false)
    expect(approvedClaimLibrarySchema.safeParse({
      ...base,
      claims: [claim({ productId: 'product-2' })],
    }).success).toBe(false)
  })

  it('refuses a library with two claims under one identity', () => {
    expect(approvedClaimLibrarySchema.safeParse({
      schemaVersion: 'approved-claim-library/v1',
      tenantId: TENANT,
      productId: 'product-1',
      claims: [claim(), claim({ text: 'Something else entirely.' })],
    }).success).toBe(false)
  })
})
