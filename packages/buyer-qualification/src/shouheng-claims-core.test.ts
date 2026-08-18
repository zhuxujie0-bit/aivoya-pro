import { describe, expect, it } from 'vitest'

import {
  validateShouhengClaims,
  ShouhengClaimsError,
} from './shouheng-claims-core.js'
import { shouhengCanonicalHash } from '@aivoya/contracts'

const tenantId = '11111111-1111-4111-8111-111111111111'
const identity = (artifactId: string, artifactType: string, schemaVersion: string, entityId: string, content: unknown) => ({
  artifactId,
  artifactType,
  schemaVersion,
  version: '1',
  fingerprint: shouhengCanonicalHash(content),
  contentFingerprint: shouhengCanonicalHash(content),
  tenantId,
  entityId,
})
const evidence = {
  id: 'ev-cert',
  tenantId,
  referenceKind: 'knowledge_evidence' as const,
  sourceType: 'trade' as const,
  sourceId: 'cert-1',
  claim: 'Certification current through 2027.',
  capturedAt: '2026-08-01T00:00:00.000Z',
  observedAt: '2026-08-01T00:00:00.000Z',
  expiresAt: '2027-01-01T00:00:00.000Z',
  confidence: 0.95,
  critical: true,
}
const approved = {
  schemaVersion: 'approved-product-claims/v1' as const,
  policyVersion: 'trade-claims/1',
  claims: [{
    id: 'claim-cert',
    text: 'Certified stainless steel grade 316L.',
    scope: 'food-processing lines in China',
    status: 'APPROVED' as const,
    evidenceIds: ['ev-cert'],
    effectiveAt: '2026-07-01T00:00:00.000Z',
    expiresAt: '2027-01-01T00:00:00.000Z',
  }],
  evidenceIds: ['ev-cert'],
}
const content = {
  schemaVersion: 'zhibi-content/v1' as const,
  channel: 'email' as const,
  subject: 'Traceable 316L supply',
  body: 'Our line uses certified stainless steel grade 316L.',
  claims: [{
    id: 'candidate-1',
    text: 'Certified stainless steel grade 316L.',
    material: true,
    approvedClaimId: 'claim-cert',
    evidenceIds: ['ev-cert'],
    scope: 'food-processing lines in China',
  }],
  evidenceIds: ['ev-cert'],
}
const base = () => ({
  tenantId,
  asOf: '2026-08-14T00:00:00.000Z',
  contentArtifact: identity('content-1', 'zhibi_content', 'zhibi-content/v1', 'contact-1', content),
  content,
  approvedClaimsArtifact: identity('approved-1', 'approved_product_claims', 'approved-product-claims/v1', 'product-1', approved),
  approvedClaims: approved,
  claimPolicy: {
    schemaVersion: 'claim-policy/v1' as const,
    version: 'trade-claims/1',
    allowedClaimIds: ['claim-cert'],
    maxClaims: 10,
  },
  evidenceRefs: [evidence],
})

describe('Shouheng validate-claims core', () => {
  it('is available as a deterministic pure evaluator', () => {
    expect(validateShouhengClaims).toBeTypeOf('function')
  })

  it('passes supported current claims and is byte-stable on replay', () => {
    const first = validateShouhengClaims(base())
    const second = validateShouhengClaims(base())
    expect(first.status).toBe('completed')
    expect(first).toEqual(second)
    expect(first.artifact?.claims[0]?.decision).toBe('PASS')
  })

  it('stops a material scope mismatch and reviews a non-material unsupported claim', () => {
    const stopped = base()
    stopped.content = {
      ...stopped.content,
      claims: [{ ...stopped.content.claims[0]!, scope: 'all global factories' }],
    }
    stopped.contentArtifact = { ...stopped.contentArtifact, contentFingerprint: shouhengCanonicalHash(stopped.content) }
    expect(validateShouhengClaims(stopped).status).toBe('stopped')
    const needsReview = base()
    needsReview.content = {
      ...needsReview.content,
      claims: [{ id: 'candidate-2', text: 'A bounded unverified detail.', material: false, evidenceIds: [] }],
      evidenceIds: [],
    }
    needsReview.contentArtifact = { ...needsReview.contentArtifact, contentFingerprint: shouhengCanonicalHash(needsReview.content) }
    needsReview.evidenceRefs = []
    needsReview.approvedClaims = { ...approved, claims: [], evidenceIds: [] }
    needsReview.approvedClaimsArtifact = { ...needsReview.approvedClaimsArtifact, contentFingerprint: shouhengCanonicalHash(needsReview.approvedClaims) }
    expect(validateShouhengClaims(needsReview).status).toBe('needs_review')
  })

  it('rejects equivalent offset timestamp bytes instead of normalizing them', () => {
    const invalid = base()
    invalid.asOf = '2026-08-13T20:00:00.000-04:00'
    expect(() => validateShouhengClaims(invalid)).toThrow(ShouhengClaimsError)
  })
})
