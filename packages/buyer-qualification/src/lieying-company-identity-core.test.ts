import { describe, expect, it } from 'vitest'

import {
  LIEYING_IDENTITY_STRENGTH_THRESHOLD,
  routeLieyingCompanyIdentity,
  type LieyingCompanyIdentityEvaluation,
} from './lieying-company-identity-core.js'

describe('Lieying public company identity routing', () => {
  it('freezes the single identity threshold and exposes a pure router', () => {
    expect(LIEYING_IDENTITY_STRENGTH_THRESHOLD).toBe(75)
    expect(routeLieyingCompanyIdentity).toBeTypeOf('function')
  })

  it('does not add an evidence-confidence threshold and requires resolvedCompanyId', () => {
    const evaluation = baseEvaluation({ identityStrength: 75, evidenceConfidence: 1, resolvedCompanyId: undefined })
    const decision = routeLieyingCompanyIdentity(evaluation)
    expect(decision.status).toBe('needs_review')
    expect(decision.reviewReasons).toContain('resolved_company_id_missing')
  })

  it('stops only when there is no usable current evidence', () => {
    const evaluation = baseEvaluation({
      identityStrength: null,
      evidenceConfidence: 0,
      ignoredEvidenceIds: [],
      components: baseEvaluation().components.map((item) => ({ ...item, state: 'STALE' as const, evidenceRefs: [] })),
    })
    expect(routeLieyingCompanyIdentity(evaluation).status).toBe('stopped')
  })

  it('routes an active contradiction to review instead of stopped', () => {
    const evaluation = baseEvaluation({
      identityStrength: 90,
      conflicts: [{ field: 'domain', severity: 'high', resolution: 'irreconcilable', evidenceIds: ['a', 'b'], explanation: 'conflict' }],
      components: [{ ...component('domain_agreement'), state: 'CONTRADICTED', evidenceRefs: ['a', 'b'] }],
      activeEvidenceIds: ['a', 'b'],
    })
    expect(routeLieyingCompanyIdentity(evaluation).status).toBe('needs_review')
  })

  it('fails closed when component references have no freshness index', () => {
    const evaluation = baseEvaluation({
      identityStrength: 90,
      conflicts: [{ field: 'domain', severity: 'high', resolution: 'irreconcilable', evidenceIds: ['ev-unknown'], explanation: 'Unindexed conflict.' }],
      components: [{ ...component('domain_agreement'), state: 'CONTRADICTED', evidenceRefs: ['ev-unknown'] }],
      activeEvidenceIds: undefined,
    })
    expect(routeLieyingCompanyIdentity(evaluation).status).toBe('stopped')
  })

  it('does not treat an all-expired conflict as usable evidence', () => {
    const evaluation = baseEvaluation({
      identityStrength: null,
      ignoredEvidenceIds: [],
      components: baseEvaluation().components.map((item) => ({
        ...item,
        state: 'STALE' as const,
        score: null,
        evidenceRefs: [],
        ignoredEvidence: [{ id: 'ev-old', reason: 'EXPIRED' as const }],
      })),
      conflicts: [{ field: 'domain', severity: 'high', resolution: 'irreconcilable', evidenceIds: ['ev-old'], explanation: 'Expired conflict.' }],
    })
    const decision = routeLieyingCompanyIdentity(evaluation)
    expect(decision.status).toBe('stopped')
    expect(decision.reviewReasons).toEqual([])
  })

  it('does not treat an all-expired explicit closure assertion as usable evidence', () => {
    const evaluation = baseEvaluation({
      identityStrength: null,
      ignoredEvidenceIds: [],
      components: baseEvaluation().components.map((item) => ({
        ...item,
        state: 'STALE' as const,
        score: null,
        evidenceRefs: [],
        ignoredEvidence: [{ id: 'ev-old', reason: 'EXPIRED' as const }],
      })),
      explicitBusinessClosed: { state: 'OBSERVED', evidenceIds: ['ev-old'] },
    })
    const decision = routeLieyingCompanyIdentity(evaluation)
    expect(decision.status).toBe('stopped')
    expect(decision.reviewReasons).toEqual([])
  })

  it('does not treat an unindexed conflict or closure reference as usable evidence', () => {
    const conflict = routeLieyingCompanyIdentity(baseEvaluation({
      identityStrength: null,
      components: baseEvaluation().components.map((item) => ({ ...item, state: 'UNKNOWN' as const, score: null, evidenceRefs: [] })),
      conflicts: [{ field: 'domain', severity: 'high', resolution: 'irreconcilable', evidenceIds: ['ev-unindexed'], explanation: 'Unindexed conflict.' }],
      activeEvidenceIds: [],
    }))
    const closed = routeLieyingCompanyIdentity(baseEvaluation({
      identityStrength: null,
      components: baseEvaluation().components.map((item) => ({ ...item, state: 'UNKNOWN' as const, score: null, evidenceRefs: [] })),
      explicitBusinessClosed: { state: 'OBSERVED', evidenceIds: ['ev-unindexed'] },
      activeEvidenceIds: [],
    }))
    expect(conflict.status).toBe('stopped')
    expect(closed.status).toBe('stopped')
  })

  it('keeps an evidence-backed blocking conflict reviewable when every scored component is unknown', () => {
    const evaluation = baseEvaluation({
      identityStrength: null,
      ignoredEvidenceIds: ['ev-old'],
      components: baseEvaluation().components.map((item) => ({ ...item, state: 'UNKNOWN' as const, score: null, evidenceRefs: [], ignoredEvidence: [{ id: 'ev-old', reason: 'EXPIRED' as const }] })),
      conflicts: [{ field: 'domain', severity: 'high', resolution: 'irreconcilable', evidenceIds: ['ev-conflict'], explanation: 'Active conflict evidence.' }],
      activeEvidenceIds: ['ev-conflict'],
    })
    expect(routeLieyingCompanyIdentity(evaluation).status).toBe('needs_review')
  })

  it('keeps an evidence-backed explicit closure blocker reviewable when every scored component is unknown', () => {
    const evaluation = baseEvaluation({
      identityStrength: null,
      ignoredEvidenceIds: ['ev-old'],
      components: baseEvaluation().components.map((item) => ({ ...item, state: 'UNKNOWN' as const, score: null, evidenceRefs: [], ignoredEvidence: [{ id: 'ev-old', reason: 'EXPIRED' as const }] })),
      explicitBusinessClosed: { state: 'OBSERVED', evidenceIds: ['ev-closed'] },
    activeEvidenceIds: ['ev-closed'],
    })
    const decision = routeLieyingCompanyIdentity(evaluation)
    expect(decision.status).toBe('needs_review')
    expect(decision.reviewReasons).toEqual(['business_closed_assertion', 'identityStrength_below_75'])
  })

  it('routes exact threshold with resolved company to completed', () => {
    expect(routeLieyingCompanyIdentity(baseEvaluation({ identityStrength: 75 })).status).toBe('completed')
  })

  it('routes 74.99 to review', () => {
    const decision = routeLieyingCompanyIdentity(baseEvaluation({ identityStrength: 74.99 }))
    expect(decision.status).toBe('needs_review')
    expect(decision.reviewReasons).toContain('identityStrength_below_75')
  })

  it('routes null strength to review when current evidence exists', () => {
    expect(routeLieyingCompanyIdentity(baseEvaluation({ identityStrength: null })).status).toBe('needs_review')
  })

  it('routes high weighted gap to review', () => {
    const decision = routeLieyingCompanyIdentity(baseEvaluation({ evidenceGaps: [{ criterion: 'domain_agreement', state: 'UNKNOWN', impact: 'HIGH', reason: 'missing', evidenceRefs: [] }] }))
    expect(decision.status).toBe('needs_review')
    expect(decision.reviewReasons).toContain('high_impact_identity_gap')
  })

  it('routes explicit closure to review only when asserted', () => {
    const decision = routeLieyingCompanyIdentity(baseEvaluation({ explicitBusinessClosed: { state: 'OBSERVED', evidenceIds: ['ev-current'] } }))
    expect(decision.status).toBe('needs_review')
    expect(decision.reviewReasons).toContain('business_closed_assertion')
  })

  it('does not treat isOperating false as closure without explicit blocker', () => {
    expect(routeLieyingCompanyIdentity(baseEvaluation({ warnings: ['isOperating=false'] })).status).toBe('completed')
  })

  it('keeps reasons deterministic and sorted', () => {
    const decision = routeLieyingCompanyIdentity(baseEvaluation({ identityStrength: 1, resolvedCompanyId: undefined }))
    expect(decision.reviewReasons).toEqual(['identityStrength_below_75', 'resolved_company_id_missing'])
  })

  it('does not mutate evaluation input', () => {
    const evaluation = baseEvaluation()
    const before = JSON.stringify(evaluation)
    routeLieyingCompanyIdentity(evaluation)
    expect(JSON.stringify(evaluation)).toBe(before)
  })
})

function component(key: string) {
  return {
    key,
    state: 'OBSERVED' as const,
    score: 10,
    maxScore: 10,
    coverage: 100,
    confidence: 10,
    evidenceRefs: ['ev-current'],
    ignoredEvidence: [],
    explanation: 'fixture',
  }
}

function baseEvaluation(overrides: Partial<LieyingCompanyIdentityEvaluation> = {}): LieyingCompanyIdentityEvaluation {
  return {
    candidateId: 'candidate-company:abc',
    candidateFingerprint: 'a'.repeat(64),
    discoveryRunId: 'discovery-run:abc',
    evaluatedAt: '2026-08-13T00:00:00.000Z',
    resolvedCompanyId: 'company-1',
    scoringModelVersion: 'qualification-v2.1/2.1.0',
    scoringModelFingerprint: 'b'.repeat(64),
    identityStrength: 90,
    evidenceCoverage: 100,
    evidenceConfidence: 20,
    activeEvidenceIds: ['ev-current'],
    components: [
      component('provider_identifiers'), component('name_agreement'), component('domain_agreement'),
      component('phone_agreement'), component('address_agreement'), component('geography_agreement'),
      component('operating_status'), component('website_ownership'), component('business_category'),
    ],
    conflicts: [],
    evidenceGaps: [],
    supportingEvidenceIds: ['ev-current'],
    ignoredEvidenceIds: [],
    unmappedFacts: [],
    warnings: [],
    ...overrides,
  }
}
