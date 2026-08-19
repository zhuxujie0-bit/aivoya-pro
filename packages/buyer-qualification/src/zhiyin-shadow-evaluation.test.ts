import { describe, expect, it } from 'vitest'

import {
  QUALIFICATION_V21_MODEL_FINGERPRINT,
  QUALIFICATION_V21_MODEL_VERSION,
} from './qualification-v2-1.js'
import { QUALIFICATION_V2_MODEL_VERSION } from './qualification-v2.js'
import {
  createProductQualificationProfile,
  notApplicableProfileFact,
  observedProfileFact,
  type ProductQualificationProfile,
} from './product-qualification-profile.js'
import type {
  CanonicalBuyerSource,
  CanonicalProductProfileSource,
  CanonicalSourceEvidence,
  ProvenancedValue,
} from './canonical-input-assembler.js'
import { evaluateHistoricalQualificationRecord } from './zhiyin-shadow-evaluation.js'

describe('Zhiyin single-record dual historical shadow evaluation', () => {
  it('evaluates one complete buyer through both historical shadows', () => {
    const result = evaluateHistoricalQualificationRecord(fixture())

    expect(result.assembly.identity).toMatchObject({
      tenantId: 'tenant-a',
      productId: 'product-a',
      buyerId: 'buyer-a',
    })
    expect(result.qualificationV2.scoringModelVersion).toBe(QUALIFICATION_V2_MODEL_VERSION)
    expect(result.qualificationV2.inputFingerprint)
      .toBe('6b7a4a74b90e124f5dad3d0e199cdae82771bf0359f51bf228818bb4684c53a6')
    expect(result.qualificationV21.scoringModelVersion).toBe(QUALIFICATION_V21_MODEL_VERSION)
    expect(result.qualificationV21.scoringModelFingerprint).toBe(QUALIFICATION_V21_MODEL_FINGERPRINT)
    expect(result.qualificationV21.inputFingerprint)
      .toBe('3f260c28e96d662c22c0a2ebe7098521be7b90b9583fc552a923f790b915488f')
  })

  it('keeps unknown identity and contact facts unknown in V2.1', () => {
    const input = fixture()
    input.buyer.company.domain = undefined
    input.buyer.company.phone = undefined
    input.buyer.contact = undefined

    const result = evaluateHistoricalQualificationRecord(input)
    expect(result.qualificationV21.dimensions.companyIdentity.components
      .filter(({ key }) => ['domain_agreement', 'phone_agreement'].includes(key)))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ key: 'domain_agreement', state: 'UNKNOWN', score: null }),
        expect.objectContaining({ key: 'phone_agreement', state: 'UNKNOWN', score: null }),
      ]))
    expect(result.qualificationV21.dimensions.contactConfidence.coverage).toBe(0)
    expect(result.qualificationV21.dimensions.contactConfidence.score).toBeNull()
  })

  it('preserves stale evidence gaps and hard conflict failures', () => {
    const input = fixture()
    input.buyer.company.conflicts = [{
      field: 'domain',
      severity: 'high',
      resolution: 'irreconcilable',
      evidenceKeys: ['company', 'trade'],
      explanation: 'Two providers disagree about the company domain.',
    }]
    input.buyerEvidence = input.buyerEvidence.map((evidence) => evidence.key === 'trade'
      ? { ...evidence, expiresAt: '2026-07-01T00:00:00.000Z' }
      : evidence)

    const result = evaluateHistoricalQualificationRecord(input)
    expect(result.qualificationV2.ignoredEvidenceRefs.some((ref) => ref.startsWith('legacy-scoped:'))).toBe(true)
    expect(result.qualificationV2.hardFailureFacts).toContain('irreconcilable_identity')
    expect(result.qualificationV2.decision).toBe('REJECTED')
    expect(result.qualificationV21.evidenceGaps.length).toBeGreaterThan(0)
    expect(result.qualificationV21.hardGates).toContainEqual(expect.objectContaining({
      key: 'identity_conflicts',
      passed: false,
    }))
  })

  it('keeps compliance suppression as an evaluator outcome', () => {
    const input = fixture()
    input.buyer.suppression = [{ kind: 'unsubscribe', channel: 'email', evidenceKey: 'suppression' }]

    const result = evaluateHistoricalQualificationRecord(input)
    expect(result.qualificationV2.decision).toBe('REJECTED')
    expect(result.qualificationV2.hardFailureFacts).toContain('suppressed')
    expect(result.qualificationV21.decision).toBe('REJECTED')
  })

  it('delegates tenant, profile, company, and evaluation-time mismatches to assemblers', () => {
    const tenantMismatch = fixture()
    tenantMismatch.tenantId = 'tenant-b'
    expect(() => evaluateHistoricalQualificationRecord(tenantMismatch)).toThrow('TENANT_MISMATCH')

    const profileMismatch = fixture()
    profileMismatch.profile.tenantId = 'tenant-b'
    expect(() => evaluateHistoricalQualificationRecord(profileMismatch)).toThrow('TENANT_MISMATCH')

    const companyMismatch = fixture()
    companyMismatch.buyer.tenantId = 'tenant-b'
    expect(() => evaluateHistoricalQualificationRecord(companyMismatch)).toThrow('TENANT_MISMATCH')

    const invalidTime = fixture()
    invalidTime.evaluatedAt = 'not-a-date'
    expect(() => evaluateHistoricalQualificationRecord(invalidTime)).toThrow('INVALID_INPUT')
  })

  it('fails closed before either shadow when profile products differ', () => {
    const input = fixture()
    input.qualificationProfile = qualificationProfile('tenant-a', 'product-b')

    expect(() => evaluateHistoricalQualificationRecord(input))
      .toThrow('HISTORICAL_SHADOW_PRODUCT_MISMATCH')
  })

  it('does not mutate caller records and uses the supplied evaluation time', () => {
    const input = fixture()
    const before = structuredClone(input)
    const first = evaluateHistoricalQualificationRecord(input)
    const second = evaluateHistoricalQualificationRecord({ ...input, evaluatedAt: '2026-08-08T00:00:00.000Z' })

    expect(input).toEqual(before)
    expect(first.qualificationV2.evaluatedAt).toBe('2026-08-07T00:00:00.000Z')
    expect(second.qualificationV2.evaluatedAt).toBe('2026-08-08T00:00:00.000Z')
    expect(second.qualificationV2.inputFingerprint).not.toBe(first.qualificationV2.inputFingerprint)
  })
})

interface SingleRecordFixture {
  tenantId: string
  evaluatedAt: string
  profile: CanonicalProductProfileSource
  qualificationProfile: ProductQualificationProfile
  productEvidence: CanonicalSourceEvidence[]
  qualificationProfileEvidence: CanonicalSourceEvidence[]
  buyer: CanonicalBuyerSource
  buyerEvidence: CanonicalSourceEvidence[]
}

function fixture(): SingleRecordFixture {
  const tenantId = 'tenant-a'
  const buyerId = 'buyer-a'
  const companyId = 'company-a'
  const contactId = 'contact-a'
  return {
    tenantId,
    evaluatedAt: '2026-08-07T00:00:00.000Z',
    profile: {
      tenantId,
      productId: 'product-a',
      profileVersion: 'product-a/1/knowledge-abcd',
      canonicalNames: fact(['industrial bearing'], ['product']),
      hsCodes: fact(['848210'], ['product']),
      applications: fact(['industrial motion'], ['product']),
      technicalCapabilities: fact(['iso 9001'], ['product']),
      certifications: fact(['iso 9001'], ['product']),
      buyerArchetypes: fact(['distributor'], ['product']),
      minimumOrderQuantity: fact(100, ['product']),
      annualCapacity: fact(100_000, ['product']),
      supportedGeographies: fact(['US'], ['product']),
    },
    qualificationProfile: qualificationProfile(tenantId, 'product-a'),
    productEvidence: [evidence(tenantId, 'product', 'product-source', { canonicalId: 'canonical-product', providerId: 'knowledge' })],
    qualificationProfileEvidence: [evidence(tenantId, 'product', 'product-source', { canonicalId: 'canonical-product', providerId: 'knowledge' })],
    buyer: {
      tenantId,
      buyerId,
      leadId: 'lead-a',
      company: {
        id: companyId,
        name: fact('Acme Bearings', ['company']),
        aliases: fact(['Acme Bearings LLC'], ['company']),
        domain: fact('acme.example', ['company']),
        phone: fact('+1 555 0100', ['company']),
        address: fact('1 Main St', ['company']),
        geography: fact('US', ['company']),
        category: fact('distributor', ['company']),
        buyerType: fact('distributor', ['company']),
        operatingStatus: fact('operating', ['company']),
        websiteOwned: fact(true, ['company']),
        providerIdentifiers: fact(['outscraper:1', 'importyeti:1'], ['company']),
        conflicts: [],
      },
      trade: {
        matchedProductNames: fact(['industrial bearing'], ['trade']),
        matchedHsCodes: fact(['848210'], ['trade']),
        applications: fact(['industrial motion'], ['trade']),
        technicalRequirements: fact(['iso 9001'], ['trade']),
        requiredCertifications: fact(['iso 9001'], ['trade']),
        requiredMinimumOrderQuantity: fact(500, ['trade']),
        requiredAnnualVolume: fact(10_000, ['trade']),
        destinationGeography: fact('US', ['trade']),
        latestImportAt: fact('2026-07-20T00:00:00.000Z', ['trade']),
        currentShipmentCount: fact(24, ['trade']),
        previousShipmentCount: fact(16, ['trade']),
        replenishmentCadenceDays: fact(30, ['trade']),
        sourcingTrigger: fact(true, ['trade']),
        supplierAdditions: fact(1, ['trade']),
        supplierRemovals: fact(1, ['trade']),
      },
      contact: {
        id: contactId,
        fullName: fact('Pat Buyer', ['contact']),
        title: fact('Procurement Director', ['contact']),
        employmentDomainMatch: fact(true, ['contact']),
        email: fact('pat@acme.example', ['contact']),
        emailVerification: fact('verified', ['contact']),
        verifiedAt: fact('2026-08-01T00:00:00.000Z', ['contact']),
        sourceCount: fact(2, ['contact']),
      },
      suppression: [],
      legacy: {
        searchLead: { credibility: 90, maturity: 86, priority: 88, reasons: ['Verified legacy fixture'] },
      },
    },
    buyerEvidence: [
      evidence(tenantId, 'company', companyId),
      evidence(tenantId, 'trade', 'trade-a', { providerId: 'importyeti', expiresAt: '2026-09-01T00:00:00.000Z' }),
      evidence(tenantId, 'contact', contactId, { providerId: 'zerobounce', expiresAt: '2026-09-01T00:00:00.000Z' }),
      evidence(tenantId, 'suppression', 'suppression-a', { canonicalId: 'canonical-suppression', providerId: 'suppression' }),
    ],
  }
}

function qualificationProfile(tenantId: string, productId: string): ProductQualificationProfile {
  const strings = (value: string[]) => observedProfileFact(value, ['canonical-product'])
  const na = <T>(reason: string) => notApplicableProfileFact<T>(reason)
  return createProductQualificationProfile({
    tenantId,
    productId,
    profileVersion: `${productId}/2.1/knowledge-abcd`,
    identity: {
      canonicalName: observedProfileFact('industrial bearing', ['canonical-product']),
      aliases: strings([]), productFamilies: strings([]), hsCodes: strings(['848210']),
      applications: strings(['industrial motion']), industries: strings(['industrial equipment']),
    },
    capabilities: {
      certifications: strings(['iso 9001']), materials: na('Material compatibility is not part of this fixture.'),
      specifications: na('No additional specification comparison applies.'), oem: na('OEM capability does not apply.'),
      odm: na('ODM capability does not apply.'), privateLabel: na('Private-label capability does not apply.'),
      customization: na('Customization capability does not apply.'),
    },
    commercial: {
      minimumOrderQuantity: observedProfileFact(100, ['canonical-product']),
      viableOrderSize: na('Viable-order-size bounds are not evaluated separately.'),
      annualCapacity: observedProfileFact(100_000, ['canonical-product']),
      leadTimeDays: na('Lead time does not apply to this fixture.'),
    },
    markets: {
      targetCountries: strings(['US']), excludedCountries: strings([]),
      targetRegions: na('Regions are not evaluated when countries are explicit.'),
    },
    buyerTargeting: {
      preferredArchetypes: strings(['distributor']), acceptableArchetypes: strings([]), excludedArchetypes: strings(['consumer']),
    },
    disqualifiers: {
      mandatoryCertifications: strings(['iso 9001']), unsupportedMarkets: strings([]),
      incompatibleBuyerTypes: strings(['consumer']), other: na('No other deterministic disqualifier applies.'),
    },
    evidenceRefs: ['canonical-product'],
    unstructuredEvidenceRefs: [],
  })
}

function evidence(tenantId: string, key: string, sourceId: string, overrides: Partial<CanonicalSourceEvidence> = {}): CanonicalSourceEvidence {
  return {
    key, tenantId, legacyId: `legacy-${key}`, providerId: 'outscraper', sourceId,
    claim: `Evidence for ${key}.`, capturedAt: '2026-08-01T00:00:00.000Z',
    observedAt: '2026-08-01T00:00:00.000Z', confidence: 0.95, ...overrides,
  }
}

function fact<T>(value: T, evidenceKeys: string[]): ProvenancedValue<T> {
  return { value, evidenceKeys }
}
