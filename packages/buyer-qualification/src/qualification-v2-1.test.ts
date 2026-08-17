import { describe, expect, it } from 'vitest'
import type { QualificationV21Input, QualificationV21Signal } from '@aivoya/contracts'

import {
  canonicalizeQualificationV21Input,
  evaluateQualificationV21,
  QUALIFICATION_V21_MODEL_FINGERPRINT,
} from './qualification-v2-1.js'

const AT = '2026-08-07T00:00:00.000Z'

describe('Qualification V2.1 evidence-aware scoring', () => {
  it('keeps the accepted V2.1 model fingerprint unchanged', () => {
    expect(QUALIFICATION_V21_MODEL_FINGERPRINT).toBe('83a8e56d3168bd2067486ff22a71e98b246b63daa2d1508bad03c2a382556be7')
  })

  it('produces high strength, coverage, and confidence for complete strong evidence', () => {
    const result = evaluateQualificationV21(baseInput())

    expect(result).toMatchObject({
      decision: 'PRIORITY',
      decisionConfidence: 'HIGH',
      scoringModelVersion: 'qualification-v2.1/2.1.0',
      dimensions: {
        buyerProductFit: { score: 100, coverage: 100, confidence: 95 },
        purchaseTiming: { score: 100, coverage: 100, confidence: 95 },
        companyIdentity: { score: 100, coverage: 100, confidence: 95 },
        contactConfidence: { score: 100, coverage: 100, confidence: 95 },
      },
      overall: { qualificationStrength: 100, evidenceCoverage: 100, evidenceConfidence: 95 },
    })
    expect(result.evidenceGaps).toEqual([])
  })

  it('keeps known strength high while reporting materially lower coverage for sparse facts', () => {
    const input = baseInput()
    input.signals.buyerProductFit.technicalCompatibility = unknown('No structured capability evidence.', 'structured_capability')
    input.signals.buyerProductFit.applicationCompatibility = unknown('No structured application evidence.', 'structured_application')
    input.signals.buyerProductFit.commercialCompatibility = unknown('No structured MOQ evidence.', 'structured_commercial_constraint')
    input.signals.buyerProductFit.operationalCompatibility = unknown('No structured capacity evidence.', 'structured_capacity')

    const result = evaluateQualificationV21(input)

    expect(result.dimensions.buyerProductFit.score).toBe(100)
    expect(result.dimensions.buyerProductFit.coverage).toBeCloseTo(48.57, 2)
    expect(result.dimensions.buyerProductFit.confidence).toBe(95)
    expect(result.decisionConfidence).toBe('MEDIUM')
    expect(result.evidenceGaps.map(({ criterion }) => criterion)).toEqual([
      'application_compatibility',
      'commercial_compatibility',
      'operational_compatibility',
      'technical_compatibility',
    ])
  })

  it('treats a missing certification requirement as UNKNOWN rather than a confirmed mismatch', () => {
    const input = baseInput()
    input.signals.buyerProductFit.technicalCompatibility = unknown(
      'Seller certification facts are unavailable.',
      'structured_certification_record',
    )
    input.signals.buyerProductFit.missingRequiredCapability = unknown(
      'A required-certification mismatch cannot be established.',
      'structured_certification_record',
    )

    const result = evaluateQualificationV21(input)

    expect(result.hardFailureFacts).not.toContain('missing_required_capability')
    expect(result.decision).toBe('NEEDS_ENRICHMENT')
    expect(result.evidenceGaps).toContainEqual(expect.objectContaining({
      criterion: 'technical_compatibility',
      state: 'UNKNOWN',
      impact: 'HIGH',
    }))
  })

  it('rejects a confirmed missing mandatory certification as a non-compensating failure', () => {
    const input = baseInput()
    input.signals.buyerProductFit.technicalCompatibility = observed(0, 'ev-product', 'HIGH')
    input.signals.buyerProductFit.missingRequiredCapability = observed(1, 'ev-product', 'HIGH')

    const result = evaluateQualificationV21(input)

    expect(result.decision).toBe('REJECTED')
    expect(result.hardFailureFacts).toContain('missing_required_capability')
  })

  it('preserves contradicted identity, reduces confidence, and requires enrichment', () => {
    const input = baseInput()
    input.evidence.push(evidence('ev-identity-conflict', 'public_business'))
    input.signals.companyIdentity.domainAgreement = contradicted('ev-identity', 'ev-identity-conflict')
    input.signals.companyIdentity.conflicts.push({
      field: 'domain',
      severity: 'high',
      resolution: 'needs_enrichment',
      evidenceIds: ['ev-identity', 'ev-identity-conflict'],
      explanation: 'Providers resolve to different domains.',
    })

    const result = evaluateQualificationV21(input)

    expect(result.decision).toBe('NEEDS_ENRICHMENT')
    expect(result.dimensions.companyIdentity.components.find(({ key }) => key === 'domain_agreement')).toMatchObject({
      state: 'CONTRADICTED',
      coverage: 100,
      confidence: 0,
      score: null,
    })
    expect(result.dimensions.companyIdentity.confidence).toBeLessThan(95)
    expect(result.supportingEvidenceRefs).not.toContain('ev-identity-conflict')
    expect(result.ignoredEvidence).toContainEqual({ id: 'ev-identity-conflict', reason: 'CONTRADICTED' })
  })

  it('derives STALE solely from evidence expiry and the caller-supplied evaluation timestamp', () => {
    const input = baseInput()
    const timingEvidence = input.evidence.find(({ id }) => id === 'ev-timing')!
    timingEvidence.expiresAt = '2026-08-06T23:59:59.000Z'

    const result = evaluateQualificationV21(input)

    expect(result.dimensions.purchaseTiming.score).toBeNull()
    expect(result.dimensions.purchaseTiming.coverage).toBe(0)
    expect(result.dimensions.purchaseTiming.components.every(({ state }) => state === 'STALE')).toBe(true)
    expect(result.evidenceGaps).toEqual(expect.arrayContaining([
      expect.objectContaining({ pillar: 'purchaseTiming', state: 'STALE' }),
    ]))
    expect(result.supportingEvidenceRefs).not.toContain('ev-timing')
    expect(result.ignoredEvidence).toContainEqual({ id: 'ev-timing', reason: 'EXPIRED' })
  })

  it('excludes NOT_APPLICABLE criteria from the coverage denominator', () => {
    const input = baseInput()
    input.signals.purchaseTiming.replenishmentCadence = notApplicable('The product is purchased per project, not replenished.')
    input.signals.purchaseTiming.sourcingTrigger = notApplicable('No sourcing trigger applies to contract renewals.')
    input.signals.purchaseTiming.supplierChangePotential = notApplicable('The buyer does not use a supplier panel.')

    const result = evaluateQualificationV21(input)

    expect(result.dimensions.purchaseTiming.score).toBe(100)
    expect(result.dimensions.purchaseTiming.coverage).toBe(100)
    expect(result.evidenceGaps.filter(({ pillar }) => pillar === 'purchaseTiming')).toEqual([])
  })

  it('canonicalizes evidence ordering for byte-stable replay', () => {
    const first = baseInput()
    first.signals.buyerProductFit.productIdentity.evidenceIds = ['ev-product', 'ev-identity']
    const second = structuredClone(first)
    second.evidence.reverse()
    second.signals.buyerProductFit.productIdentity.evidenceIds.reverse()

    const firstResult = evaluateQualificationV21(first)
    const secondResult = evaluateQualificationV21(second)

    expect(secondResult.inputFingerprint).toBe(firstResult.inputFingerprint)
    expect(JSON.stringify(secondResult)).toBe(JSON.stringify(firstResult))
  })

  it('uses explicit UTF-16 code-unit ordering for non-ASCII evidence and conflict keys', () => {
    const input = baseInput()
    input.evidence.push(evidence('é', 'public_web'), evidence('z', 'public_web'), evidence('a', 'public_web'))
    input.signals.companyIdentity.conflicts.push({
      field: 'é',
      severity: 'low',
      resolution: 'visible',
      evidenceIds: ['ev-identity', 'é'],
      explanation: 'é conflict.',
    })
    const canonical = canonicalizeQualificationV21Input(input)
    expect(canonical.evidence.map(({ id }) => id).filter((id) => ['a', 'z', 'é'].includes(id))).toEqual(['a', 'z', 'é'])
    expect(canonical.signals.companyIdentity.conflicts.map(({ field }) => field)).toEqual(['é'])

    const reordered = structuredClone(input)
    reordered.evidence.reverse()
    reordered.signals.companyIdentity.conflicts.reverse()
    expect(evaluateQualificationV21(reordered).inputFingerprint).toBe(evaluateQualificationV21(input).inputFingerprint)
  })

  it('produces byte-identical output for identical profile, evidence, and evaluation timestamp', () => {
    const input = baseInput()

    expect(JSON.stringify(evaluateQualificationV21(structuredClone(input))))
      .toBe(JSON.stringify(evaluateQualificationV21(input)))
  })

  it('keeps suppression, unsubscribe, bounce, and complaint gates non-compensating', () => {
    for (const key of ['suppressed', 'hardBounce', 'complaint', 'prohibitedOutreach'] as const) {
      const input = baseInput()
      input.signals.compliance[key] = observed(1, 'ev-compliance', 'HIGH')

      const result = evaluateQualificationV21(input)

      expect(result.overall.qualificationStrength).toBe(100)
      expect(result.decision).toBe('REJECTED')
    }
  })

  it('keeps a qualified company without a contact distinct from a failed company qualification', () => {
    const input = baseInput()
    input.signals.contactConfidence.present = false
    for (const key of [
      'purchasingInfluence', 'seniority', 'employmentDomainMatch',
      'verifiedReachableChannels', 'freshness', 'corroboration',
    ] as const) {
      input.signals.contactConfidence[key] = unknown('No contact evidence is available.', 'verified_buyer_contact')
    }

    const result = evaluateQualificationV21(input)

    expect(result.decision).toBe('QUALIFIED_COMPANY')
    expect(result.evidenceGaps.filter(({ pillar }) => pillar === 'contactConfidence')).not.toHaveLength(0)
    expect(result.hardGates.find(({ key }) => key === 'contact_confidence')?.passed).toBe(false)
  })
})

function baseInput(): QualificationV21Input {
  return {
    tenantId: 'tenant-a',
    companyId: 'company-a',
    productId: 'product-a',
    productQualificationProfileVersion: '2.1.0',
    productQualificationProfileFingerprint: 'a'.repeat(64),
    evaluatedAt: AT,
    evidence: [
      evidence('ev-product', 'tenant_document'),
      evidence('ev-timing', 'trade'),
      evidence('ev-identity', 'public_business'),
      evidence('ev-contact', 'contact_provider'),
      evidence('ev-compliance', 'interaction_event'),
    ],
    signals: {
      buyerProductFit: {
        productIdentity: observed(1, 'ev-product', 'HIGH'),
        technicalCompatibility: observed(1, 'ev-product', 'HIGH'),
        applicationCompatibility: observed(1, 'ev-product', 'MEDIUM'),
        buyerArchetype: observed(1, 'ev-product', 'MEDIUM'),
        commercialCompatibility: observed(1, 'ev-product', 'MEDIUM'),
        operationalCompatibility: observed(1, 'ev-product', 'MEDIUM'),
        missingRequiredCapability: observed(0, 'ev-product', 'HIGH'),
        excludedBuyerType: observed(0, 'ev-product', 'HIGH'),
        unsupportedMarket: observed(0, 'ev-product', 'HIGH'),
        explicitProductMismatch: observed(0, 'ev-product', 'HIGH'),
      },
      purchaseTiming: {
        shipmentRecency: observed(1, 'ev-timing', 'MEDIUM'),
        frequencyTrend: observed(1, 'ev-timing', 'MEDIUM'),
        replenishmentCadence: observed(1, 'ev-timing', 'LOW'),
        sourcingTrigger: observed(1, 'ev-timing', 'MEDIUM'),
        supplierChangePotential: observed(1, 'ev-timing', 'LOW'),
      },
      companyIdentity: {
        providerIdentifiers: observed(1, 'ev-identity', 'HIGH'),
        nameAgreement: observed(1, 'ev-identity', 'HIGH'),
        domainAgreement: observed(1, 'ev-identity', 'HIGH'),
        phoneAgreement: observed(1, 'ev-identity', 'MEDIUM'),
        addressAgreement: observed(1, 'ev-identity', 'MEDIUM'),
        geographyAgreement: observed(1, 'ev-identity', 'MEDIUM'),
        operatingStatus: observed(1, 'ev-identity', 'HIGH'),
        websiteOwnership: observed(1, 'ev-identity', 'MEDIUM'),
        businessCategory: observed(1, 'ev-identity', 'LOW'),
        businessClosed: observed(0, 'ev-identity', 'HIGH'),
        conflicts: [],
      },
      contactConfidence: {
        present: true,
        purchasingInfluence: observed(1, 'ev-contact', 'HIGH'),
        seniority: observed(1, 'ev-contact', 'MEDIUM'),
        employmentDomainMatch: observed(1, 'ev-contact', 'HIGH'),
        verifiedReachableChannels: observed(1, 'ev-contact', 'HIGH'),
        freshness: observed(1, 'ev-contact', 'MEDIUM'),
        corroboration: observed(1, 'ev-contact', 'LOW'),
      },
      compliance: {
        suppressed: observed(0, 'ev-compliance', 'HIGH'),
        hardBounce: observed(0, 'ev-compliance', 'HIGH'),
        complaint: observed(0, 'ev-compliance', 'HIGH'),
        prohibitedOutreach: observed(0, 'ev-compliance', 'HIGH'),
      },
    },
  }
}

function observed(value: number, evidenceId: string, impact: QualificationV21Signal['impact']): QualificationV21Signal {
  return { state: 'OBSERVED', value, evidenceIds: [evidenceId], explanation: `Observed fixture value ${value}.`, impact }
}

function unknown(reason: string, suggestedEvidenceType: string): QualificationV21Signal {
  return { state: 'UNKNOWN', evidenceIds: [], explanation: reason, impact: 'HIGH', suggestedEvidenceType }
}

function notApplicable(reason: string): QualificationV21Signal {
  return { state: 'NOT_APPLICABLE', evidenceIds: [], explanation: reason, impact: 'LOW' }
}

function contradicted(first: string, second: string): QualificationV21Signal {
  return {
    state: 'CONTRADICTED',
    evidenceIds: [first, second],
    explanation: 'Material identity evidence conflicts.',
    impact: 'HIGH',
    contradiction: { evidenceIds: [first, second], reason: 'Providers disagree.' },
  }
}

function evidence(id: string, sourceType: QualificationV21Input['evidence'][number]['sourceType']): QualificationV21Input['evidence'][number] {
  return {
    id,
    tenantId: 'tenant-a',
    referenceKind: 'canonical',
    sourceType,
    sourceId: `source-${id}`,
    claim: `Structured claim for ${id}.`,
    capturedAt: '2026-08-01T00:00:00.000Z',
    observedAt: '2026-08-01T00:00:00.000Z',
    expiresAt: '2026-09-01T00:00:00.000Z',
    confidence: 0.95,
    critical: false,
  }
}
