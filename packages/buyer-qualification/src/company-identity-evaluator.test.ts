import { describe, expect, it } from 'vitest'
import type { QualificationV21Input, QualificationV21Signal } from '@aivoya/contracts'

import {
  evaluateCompanyIdentityV21,
  QUALIFICATION_V21_COMPANY_IDENTITY_COMPONENTS,
} from './company-identity-evaluator.js'
import { evaluateQualificationV21, QUALIFICATION_V21_MODEL_FINGERPRINT } from './qualification-v2-1.js'

const AT = '2026-08-13T00:00:00.000Z'

describe('shared Qualification V2.1 company identity evaluator', () => {
  it('matches the existing V2.1 identity dimension for a complete evidence set', () => {
    const evidence = [identityEvidence('ev-identity', 0.95)]
    const signals = completeIdentitySignals()

    const result = evaluateCompanyIdentityV21({
      tenantId: 'tenant-a',
      evaluatedAt: AT,
      evidence,
      signals,
    })

    expect(result).toMatchObject({ score: 100, coverage: 100, confidence: 95 })
    expect(result.components.map(({ key }) => key)).toEqual([
      'provider_identifiers', 'name_agreement', 'domain_agreement',
      'phone_agreement', 'address_agreement', 'geography_agreement',
      'operating_status', 'website_ownership', 'business_category',
    ])
    expect(QUALIFICATION_V21_COMPANY_IDENTITY_COMPONENTS.map(([key]) => key)).toEqual(
      result.components.map(({ key }) => key),
    )
    expect(QUALIFICATION_V21_MODEL_FINGERPRINT).toBe('83a8e56d3168bd2067486ff22a71e98b246b63daa2d1508bad03c2a382556be7')
  })

  it('keeps UNKNOWN, CONTRADICTED, STALE, and NOT_APPLICABLE semantics exact', () => {
    const evidence = [identityEvidence('ev-current', 0.95), identityEvidence('ev-expired', 0.95)]
    const signals = completeIdentitySignals()
    signals.providerIdentifiers = unknown('No provider identity is available.')
    signals.nameAgreement = contradicted('ev-current', 'ev-expired')
    signals.domainAgreement = observed(1, 'ev-expired')
    signals.phoneAgreement = notApplicable('No phone is published.')

    const result = evaluateCompanyIdentityV21({
      tenantId: 'tenant-a',
      evaluatedAt: AT,
      evidence: evidence.map((item) => item.id === 'ev-expired'
        ? { ...item, expiresAt: '2026-08-12T23:59:59.000Z' }
        : { ...item, expiresAt: AT }),
      signals,
    })

    expect(result.components.find(({ key }) => key === 'provider_identifiers')).toMatchObject({
      state: 'UNKNOWN', score: null, coverage: 0, confidence: 0,
    })
    expect(result.components.find(({ key }) => key === 'name_agreement')).toMatchObject({
      state: 'CONTRADICTED', score: null, coverage: 100, confidence: 0,
    })
    expect(result.components.find(({ key }) => key === 'domain_agreement')).toMatchObject({
      state: 'STALE', score: null, coverage: 0, confidence: 0,
    })
    expect(result.components.find(({ key }) => key === 'phone_agreement')).toMatchObject({
      state: 'NOT_APPLICABLE', score: null, coverage: 100, confidence: 0,
    })
    expect(result.ignoredEvidence).toContainEqual({ id: 'ev-expired', reason: 'EXPIRED' })
  })

  it('treats an expiry timestamp equal to evaluatedAt as current', () => {
    const result = evaluateCompanyIdentityV21({
      tenantId: 'tenant-a',
      evaluatedAt: AT,
      evidence: [identityEvidence('ev-identity', 0.95, AT)],
      signals: completeIdentitySignals(),
    })

    expect(result.components.every(({ state }) => state === 'OBSERVED')).toBe(true)
    expect(result.confidence).toBe(95)
  })

  it('keeps inferred confidence at the frozen 0.85 multiplier and missing references UNKNOWN', () => {
    const signals = completeIdentitySignals()
    signals.providerIdentifiers = {
      state: 'INFERRED',
      value: 1,
      evidenceIds: ['ev-identity'],
      explanation: 'Provider identity was derived from corroborating records.',
      impact: 'HIGH',
      derivation: { ruleId: 'identity-rule-1', inputEvidenceIds: ['ev-identity'] },
    }
    signals.nameAgreement = observed(1, 'missing-evidence')

    const result = evaluateCompanyIdentityV21({
      tenantId: 'tenant-a',
      evaluatedAt: AT,
      evidence: [identityEvidence('ev-identity', 0.95)],
      signals,
    })

    expect(result.components.find(({ key }) => key === 'provider_identifiers')).toMatchObject({
      state: 'INFERRED', score: 15, confidence: 80.75, evidenceRefs: ['ev-identity'],
    })
    expect(result.components.find(({ key }) => key === 'name_agreement')).toMatchObject({
      state: 'UNKNOWN', score: null, coverage: 0, confidence: 0,
      ignoredEvidence: [{ id: 'missing-evidence', reason: 'MISSING_REFERENCE' }],
    })
  })

  it('is byte-identical to the full Qualification V2.1 identity dimension delegation', () => {
    const evidence = [identityEvidence('ev-identity', 0.95)]
    const input: QualificationV21Input = {
      tenantId: 'tenant-a',
      companyId: 'company-a',
      productId: 'product-a',
      productQualificationProfileVersion: 'profile/1',
      productQualificationProfileFingerprint: 'a'.repeat(64),
      evaluatedAt: AT,
      evidence,
      signals: {
        buyerProductFit: sixSignalGroup('ev-identity'),
        purchaseTiming: fiveSignalGroup('ev-identity'),
        companyIdentity: completeIdentitySignals(),
        contactConfidence: { present: true, ...contactSignalGroup('ev-identity') },
        compliance: {
          suppressed: observed(0, 'ev-identity'),
          hardBounce: observed(0, 'ev-identity'),
          complaint: observed(0, 'ev-identity'),
          prohibitedOutreach: observed(0, 'ev-identity'),
        },
      },
    }

    const full = evaluateQualificationV21(input)
    const extracted = evaluateCompanyIdentityV21({
      tenantId: input.tenantId,
      evaluatedAt: input.evaluatedAt,
      evidence: input.evidence,
      signals: input.signals.companyIdentity,
    })

    expect(JSON.stringify(extracted)).toBe(JSON.stringify(full.dimensions.companyIdentity))
    expect(full.scoringModelFingerprint).toBe('83a8e56d3168bd2067486ff22a71e98b246b63daa2d1508bad03c2a382556be7')
  })
})

function completeIdentitySignals(): QualificationV21Input['signals']['companyIdentity'] {
  return {
    providerIdentifiers: observed(1, 'ev-identity'),
    nameAgreement: observed(1, 'ev-identity'),
    domainAgreement: observed(1, 'ev-identity'),
    phoneAgreement: observed(1, 'ev-identity'),
    addressAgreement: observed(1, 'ev-identity'),
    geographyAgreement: observed(1, 'ev-identity'),
    operatingStatus: observed(1, 'ev-identity'),
    websiteOwnership: observed(1, 'ev-identity'),
    businessCategory: observed(1, 'ev-identity'),
    businessClosed: observed(0, 'ev-identity'),
    conflicts: [],
  }
}

function sixSignalGroup(evidenceId: string) {
  return {
    productIdentity: observed(1, evidenceId),
    technicalCompatibility: observed(1, evidenceId),
    applicationCompatibility: observed(1, evidenceId),
    buyerArchetype: observed(1, evidenceId),
    commercialCompatibility: observed(1, evidenceId),
    operationalCompatibility: observed(1, evidenceId),
    missingRequiredCapability: observed(0, evidenceId),
    excludedBuyerType: observed(0, evidenceId),
    unsupportedMarket: observed(0, evidenceId),
    explicitProductMismatch: observed(0, evidenceId),
  }
}

function fiveSignalGroup(evidenceId: string) {
  return {
    shipmentRecency: observed(1, evidenceId),
    frequencyTrend: observed(1, evidenceId),
    replenishmentCadence: observed(1, evidenceId),
    sourcingTrigger: observed(1, evidenceId),
    supplierChangePotential: observed(1, evidenceId),
  }
}

function contactSignalGroup(evidenceId: string) {
  return {
    purchasingInfluence: observed(1, evidenceId),
    seniority: observed(1, evidenceId),
    employmentDomainMatch: observed(1, evidenceId),
    verifiedReachableChannels: observed(1, evidenceId),
    freshness: observed(1, evidenceId),
    corroboration: observed(1, evidenceId),
  }
}

function observed(value: number, evidenceId: string): QualificationV21Signal {
  return { state: 'OBSERVED', value, evidenceIds: [evidenceId], explanation: `Observed ${value}.`, impact: 'MEDIUM' }
}

function unknown(explanation: string): QualificationV21Signal {
  return { state: 'UNKNOWN', evidenceIds: [], explanation, impact: 'HIGH' }
}

function contradicted(first: string, second: string): QualificationV21Signal {
  return {
    state: 'CONTRADICTED', evidenceIds: [first, second], explanation: 'Sources disagree.', impact: 'HIGH',
    contradiction: { evidenceIds: [first, second], reason: 'Sources disagree.' },
  }
}

function notApplicable(explanation: string): QualificationV21Signal {
  return { state: 'NOT_APPLICABLE', evidenceIds: [], explanation, impact: 'LOW' }
}

function identityEvidence(id: string, confidence: number, expiresAt?: string): QualificationV21Input['evidence'][number] {
  return {
    id,
    tenantId: 'tenant-a',
    referenceKind: 'canonical',
    sourceType: 'public_business',
    sourceId: `source-${id}`,
    claim: `Identity evidence for ${id}.`,
    capturedAt: AT,
    ...(expiresAt ? { expiresAt } : {}),
    confidence,
    critical: false,
  }
}
