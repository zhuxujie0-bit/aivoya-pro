import { describe, expect, it } from 'vitest'
import type { QualificationV2Input, QualificationV2Signal } from '@aivoya/contracts'

import { evaluateQualificationV2, QualificationV2InputError } from './qualification-v2.js'

const EVALUATED_AT = '2026-08-07T00:00:00.000Z'
const TENANT_ID = 'tenant-golden'

describe('Qualification V2 golden decisions', () => {
  it('awards the full product-identity component only for an exact product match', () => {
    const result = evaluateQualificationV2(baseInput())

    expect(result.dimensions.buyerProductFit.components[0]).toMatchObject({
      key: 'product_identity',
      score: 12,
      maxScore: 12,
      evidenceRefs: ['ev-product'],
    })
    expect(result.decision).toBe('PRIORITY')
  })

  it('rejects a keyword-only false positive because semantic similarity is not qualifying evidence', () => {
    const input = baseInput()
    input.signals.buyerProductFit.productIdentity = {
      ...input.signals.buyerProductFit.productIdentity,
      matchType: 'keyword_only',
    }

    const result = evaluateQualificationV2(input)

    expect(result.decision).toBe('REJECTED')
    expect(result.dimensions.buyerProductFit.components[0]?.score).toBe(0)
    expect(result.hardFailureFacts).toContain('semantic_only_product_match')
  })

  it('rejects an unsupported technical requirement because a required capability is non-compensating', () => {
    const input = baseInput()
    input.signals.buyerProductFit.missingRequiredCapability = true

    const result = evaluateQualificationV2(input)

    expect(result.decision).toBe('REJECTED')
    expect(result.hardFailureFacts).toContain('missing_required_capability')
    expect(result.hardGates.find(({ key }) => key === 'compliance')?.passed).toBe(true)
  })

  it('keeps a valid buyer with no valid contact at QUALIFIED_COMPANY', () => {
    const input = baseInput()
    input.signals.contactConfidence = emptyContact()

    const result = evaluateQualificationV2(input)

    expect(result.decision).toBe('QUALIFIED_COMPANY')
    expect(result.dimensions.contactConfidence.score).toBe(0)
    expect(result.warnings).toContain('contact_evidence_missing')
  })

  it('routes stale company evidence to NEEDS_ENRICHMENT because expired evidence contributes nothing', () => {
    const input = baseInput()
    const identity = input.evidence.find(({ id }) => id === 'ev-identity')
    if (!identity) throw new Error('fixture identity evidence missing')
    identity.expiresAt = '2026-08-06T23:59:59.000Z'

    const result = evaluateQualificationV2(input)

    expect(result.decision).toBe('NEEDS_ENRICHMENT')
    expect(result.dimensions.companyIdentity.score).toBe(0)
    expect(result.ignoredEvidenceRefs).toContain('ev-identity')
  })

  it('rejects irreconcilable contradictory company identity while preserving the conflict', () => {
    const input = baseInput()
    input.evidence.push(evidence('ev-identity-conflict', 'public_business'))
    input.signals.companyIdentity.conflicts.push({
      field: 'domain',
      severity: 'high',
      resolution: 'irreconcilable',
      evidenceIds: ['ev-identity', 'ev-identity-conflict'],
      explanation: 'Two verified provider identities resolve to different operating companies.',
    })

    const result = evaluateQualificationV2(input)

    expect(result.decision).toBe('REJECTED')
    expect(result.conflicts).toHaveLength(1)
    expect(result.hardFailureFacts).toContain('irreconcilable_identity')
  })

  it('rejects a suppressed contact even when all numeric scores are perfect', () => {
    const input = baseInput()
    input.signals.compliance.suppressed = true

    const result = evaluateQualificationV2(input)

    expect(result.overall).toBe(100)
    expect(result.decision).toBe('REJECTED')
    expect(result.hardFailureFacts).toContain('suppressed')
  })

  it('does not let a high overall score compensate for a failed product-fit gate', () => {
    const input = baseInput()
    for (const key of productSignalKeys) {
      input.signals.buyerProductFit[key] = {
        ...input.signals.buyerProductFit[key],
        value: 0.69,
      } as never
    }

    const result = evaluateQualificationV2(input)

    expect(result.overall).toBe(89.15)
    expect(result.dimensions.buyerProductFit.score).toBe(69)
    expect(result.decision).toBe('NEEDS_ENRICHMENT')
  })

  it('assigns NURTURE when fit and identity are strong but purchase timing is weak', () => {
    const input = baseInput()
    for (const key of timingSignalKeys) {
      input.signals.purchaseTiming[key] = signal(0.2, 'ev-timing')
    }

    const result = evaluateQualificationV2(input)

    expect(result.dimensions.purchaseTiming.score).toBe(20)
    expect(result.overall).toBe(80)
    expect(result.decision).toBe('NURTURE')
  })

  it('assigns PRIORITY when fit, timing, identity, contact, evidence, and overall gates pass', () => {
    const result = evaluateQualificationV2(baseInput())

    expect(result).toMatchObject({
      decision: 'PRIORITY',
      evidenceConfidence: 95,
      overall: 100,
      scoringModelVersion: 'qualification-v2/1.0.0',
      productQualificationProfileVersion: 'product-profile/1.0.0',
      evaluatedAt: EVALUATED_AT,
    })
    expect(result.hardGates.every(({ passed }) => passed)).toBe(true)
  })

  it('rejects tenant-mismatched evidence before calculating any score', () => {
    const input = baseInput()
    input.evidence[0] = { ...input.evidence[0]!, tenantId: 'tenant-other' }

    expect(() => evaluateQualificationV2(input)).toThrowError(
      new QualificationV2InputError('TENANT_EVIDENCE_MISMATCH', ['ev-product']),
    )
  })

  it('produces byte-identical output for identical canonical input', () => {
    const input = baseInput()

    const first = JSON.stringify(evaluateQualificationV2(input))
    const second = JSON.stringify(evaluateQualificationV2(structuredClone(input)))

    expect(second).toBe(first)
  })

  it('produces the same fingerprint when set-like evidence arrays arrive in a different order', () => {
    const first = baseInput()
    first.signals.buyerProductFit.productIdentity.evidenceIds = ['ev-product', 'ev-identity']
    const second = structuredClone(first)
    second.evidence.reverse()
    second.signals.buyerProductFit.productIdentity.evidenceIds.reverse()

    const firstResult = evaluateQualificationV2(first)
    const secondResult = evaluateQualificationV2(second)

    expect(secondResult.inputFingerprint).toBe(firstResult.inputFingerprint)
    expect(JSON.stringify(secondResult)).toBe(JSON.stringify(firstResult))
  })
})

const productSignalKeys = [
  'productIdentity',
  'technicalCompatibility',
  'applicationCompatibility',
  'buyerArchetype',
  'commercialCompatibility',
  'operationalCompatibility',
] as const

const timingSignalKeys = [
  'shipmentRecency',
  'frequencyTrend',
  'replenishmentCadence',
  'sourcingTrigger',
  'supplierChangePotential',
] as const

function baseInput(): QualificationV2Input {
  return {
    tenantId: TENANT_ID,
    companyId: 'company-golden',
    productQualificationProfileVersion: 'product-profile/1.0.0',
    evaluatedAt: EVALUATED_AT,
    evidence: [
      evidence('ev-product', 'trade'),
      evidence('ev-timing', 'trade'),
      evidence('ev-identity', 'public_business'),
      evidence('ev-contact', 'email_verifier'),
      evidence('ev-compliance', 'human'),
    ],
    signals: {
      buyerProductFit: {
        productIdentity: { ...signal(1, 'ev-product'), matchType: 'exact_hs_or_trade' },
        technicalCompatibility: signal(1, 'ev-product'),
        applicationCompatibility: signal(1, 'ev-product'),
        buyerArchetype: signal(1, 'ev-product'),
        commercialCompatibility: signal(1, 'ev-product'),
        operationalCompatibility: signal(1, 'ev-product'),
        missingRequiredCapability: false,
        excludedBuyerType: false,
        explicitProductMismatch: false,
      },
      purchaseTiming: {
        shipmentRecency: signal(1, 'ev-timing'),
        frequencyTrend: signal(1, 'ev-timing'),
        replenishmentCadence: signal(1, 'ev-timing'),
        sourcingTrigger: signal(1, 'ev-timing'),
        supplierChangePotential: signal(1, 'ev-timing'),
      },
      companyIdentity: {
        providerIdentifiers: signal(1, 'ev-identity'),
        nameAgreement: signal(1, 'ev-identity'),
        domainAgreement: signal(1, 'ev-identity'),
        phoneAgreement: signal(1, 'ev-identity'),
        addressAgreement: signal(1, 'ev-identity'),
        geographyAgreement: signal(1, 'ev-identity'),
        operatingStatus: signal(1, 'ev-identity'),
        websiteOwnership: signal(1, 'ev-identity'),
        businessCategory: signal(1, 'ev-identity'),
        businessClosed: false,
        conflicts: [],
      },
      contactConfidence: fullContact(),
      compliance: {
        suppressed: false,
        hardBounce: false,
        complaint: false,
        prohibitedOutreach: false,
        evidenceIds: ['ev-compliance'],
      },
    },
  }
}

function evidence(
  id: string,
  sourceType: QualificationV2Input['evidence'][number]['sourceType'],
): QualificationV2Input['evidence'][number] {
  return {
    id,
    tenantId: TENANT_ID,
    referenceKind: 'canonical',
    sourceType,
    sourceId: `source-${id}`,
    claim: `Verified fixture claim for ${id}.`,
    capturedAt: '2026-08-01T00:00:00.000Z',
    observedAt: '2026-08-01T00:00:00.000Z',
    expiresAt: '2026-09-01T00:00:00.000Z',
    confidence: 0.95,
    critical: false,
  }
}

function signal(value: number, evidenceId: string): QualificationV2Signal {
  return {
    value,
    evidenceIds: [evidenceId],
    explanation: `Fixture assessment at ${value}.`,
  }
}

function fullContact(): QualificationV2Input['signals']['contactConfidence'] {
  return {
    present: true,
    purchasingInfluence: signal(1, 'ev-contact'),
    seniority: signal(1, 'ev-contact'),
    employmentDomainMatch: signal(1, 'ev-contact'),
    verifiedReachableChannels: signal(1, 'ev-contact'),
    freshness: signal(1, 'ev-contact'),
    corroboration: signal(1, 'ev-contact'),
  }
}

function emptyContact(): QualificationV2Input['signals']['contactConfidence'] {
  const missing = (): QualificationV2Signal => ({
    value: 0,
    evidenceIds: [],
    explanation: 'No valid contact evidence is available.',
  })
  return {
    present: false,
    purchasingInfluence: missing(),
    seniority: missing(),
    employmentDomainMatch: missing(),
    verifiedReachableChannels: missing(),
    freshness: missing(),
    corroboration: missing(),
  }
}
