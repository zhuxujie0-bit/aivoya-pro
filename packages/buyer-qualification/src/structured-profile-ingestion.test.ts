import { describe, expect, it } from 'vitest'

import {
  notApplicableProfileFact,
  observedProfileFact,
  unknownProfileFact,
  type ProductQualificationProfileDraft,
} from './product-qualification-profile.js'
import { prepareStructuredProductQualificationProfileIngestion } from './structured-profile-ingestion.js'

describe('structured ProductQualificationProfile ingestion preparation', () => {
  it('canonicalizes explicit facts while preserving false, UNKNOWN, NOT_APPLICABLE, contradiction, stale, and derivation semantics', () => {
    const profile = draft()
    profile.capabilities.oem = observedProfileFact(false, ['ev-capability'], { confidence: 0.98 })
    profile.capabilities.odm = notApplicableProfileFact('ODM does not apply to this offer.')
    profile.capabilities.certifications = {
      state: 'CONTRADICTED', value: ['UL'], evidenceRefs: ['ev-cert-positive'], confidence: 0.5,
      reason: 'Structured certification records conflict.',
      contradiction: { evidenceRefs: ['ev-cert-negative'], reason: 'The current registry has no UL record.' },
    }
    profile.capabilities.materials = {
      state: 'STALE', value: ['steel'], evidenceRefs: ['ev-material'], confidence: 0.8,
      reason: 'The material declaration expired.', observedAt: '2025-01-01T00:00:00.000Z',
      expiresAt: '2026-01-01T00:00:00.000Z',
    }
    profile.capabilities.customization = {
      state: 'INFERRED', value: true, evidenceRefs: [], confidence: 0.75,
      reason: 'A deterministic capability rule matched.',
      derivation: { ruleId: 'capability-rule/1', inputEvidenceRefs: ['ev-derivation'] },
    }
    profile.evidenceRefs.push(
      'ev-capability', 'ev-cert-positive', 'ev-cert-negative', 'ev-material', 'ev-derivation',
    )

    const prepared = prepareStructuredProductQualificationProfileIngestion({
      profile,
      effectiveAt: '2026-08-07T00:00:00.000Z',
      evidence: evidenceCatalog(profile),
    })

    expect(prepared.draft.capabilities.oem).toMatchObject({ state: 'OBSERVED', value: false })
    expect(prepared.draft.capabilities.privateLabel).toMatchObject({ state: 'UNKNOWN' })
    expect('value' in prepared.draft.capabilities.privateLabel).toBe(false)
    expect(prepared.draft.capabilities.odm).toMatchObject({ state: 'NOT_APPLICABLE', evidenceRefs: [] })
    expect(prepared.draft.capabilities.certifications).toMatchObject({
      state: 'CONTRADICTED', evidenceRefs: ['ev-cert-positive'],
      contradiction: { evidenceRefs: ['ev-cert-negative'] },
    })
    expect(prepared.draft.capabilities.materials).toMatchObject({
      state: 'STALE', expiresAt: '2026-01-01T00:00:00.000Z',
    })
    expect(prepared.draft.capabilities.customization).toMatchObject({
      state: 'INFERRED', derivation: { ruleId: 'capability-rule/1', inputEvidenceRefs: ['ev-derivation'] },
    })
    expect(prepared.semanticFingerprint).toMatch(/^[a-f0-9]{64}$/)
  })

  it('rejects semantic-state metadata that would make authoring ambiguous', () => {
    const invalidInferred = draft()
    invalidInferred.capabilities.oem = {
      state: 'INFERRED', value: true, evidenceRefs: [], reason: 'Missing deterministic derivation metadata.',
    }
    const invalidUnknown = draft()
    invalidUnknown.capabilities.oem = {
      state: 'UNKNOWN', value: false, evidenceRefs: [], reason: 'Unknown cannot carry a confirmed value.',
    }
    const invalidContradiction = draft()
    invalidContradiction.capabilities.certifications = {
      state: 'CONTRADICTED', evidenceRefs: ['ev-name'], reason: 'Missing contradictory source metadata.',
    }
    const invalidStale = draft()
    invalidStale.capabilities.certifications = {
      state: 'STALE', evidenceRefs: ['ev-name'], reason: 'Missing expiry metadata.',
    }
    const invalidUnknownMetadata = draft()
    invalidUnknownMetadata.capabilities.privateLabel = {
      ...unknownProfileFact('The capability is unknown.'), confidence: 0.9,
    }
    const invalidNotApplicableMetadata = draft()
    invalidNotApplicableMetadata.capabilities.odm = {
      ...notApplicableProfileFact('ODM does not apply.'), observedAt: '2026-01-01T00:00:00.000Z',
    }

    for (const [profile, code] of [
      [invalidInferred, 'STRUCTURED_PROFILE_INFERRED_DERIVATION_REQUIRED'],
      [invalidUnknown, 'STRUCTURED_PROFILE_UNKNOWN_MUST_NOT_HAVE_VALUE'],
      [invalidContradiction, 'STRUCTURED_PROFILE_CONTRADICTION_REQUIRED'],
      [invalidStale, 'STRUCTURED_PROFILE_STALE_EXPIRY_REQUIRED'],
      [invalidUnknownMetadata, 'STRUCTURED_PROFILE_UNKNOWN_METADATA_FORBIDDEN'],
      [invalidNotApplicableMetadata, 'STRUCTURED_PROFILE_NOT_APPLICABLE_METADATA_FORBIDDEN'],
    ] as const) {
      expect(() => prepareStructuredProductQualificationProfileIngestion({
        profile,
        effectiveAt: '2026-08-07T00:00:00.000Z',
        evidence: evidenceCatalog(profile),
      })).toThrow(code)
    }
  })

  it('does not allow unstructured prose evidence to become structured qualification truth', () => {
    const profile = draft()
    profile.capabilities.certifications = observedProfileFact(['UL'], ['ev-prose'])

    expect(() => prepareStructuredProductQualificationProfileIngestion({
      profile,
      effectiveAt: '2026-08-07T00:00:00.000Z',
      evidence: evidenceCatalog(profile),
    })).toThrow('STRUCTURED_PROFILE_UNSTRUCTURED_EVIDENCE_USED_AS_FACT:ev-prose')
  })

  it('rejects evidence owned by another tenant', () => {
    const profile = draft()

    expect(() => prepareStructuredProductQualificationProfileIngestion({
      profile,
      effectiveAt: '2026-08-07T00:00:00.000Z',
      evidence: evidenceCatalog(profile).map((item) => ({ ...item, tenantId: 'tenant-b' })),
    })).toThrow('PRODUCT_QUALIFICATION_PROFILE_EVIDENCE_TENANT_MISMATCH')
  })

  it('produces identical prepared input for semantically identical ordering', () => {
    const first = draft()
    first.identity.aliases = observedProfileFact(['Robot B', 'Robot A'], ['ev-alias-b', 'ev-alias-a'])
    first.evidenceRefs.push('ev-alias-b', 'ev-alias-a')
    const second = structuredClone(first)
    second.identity.aliases.value?.reverse()
    second.identity.aliases.evidenceRefs.reverse()
    second.evidenceRefs.reverse()
    const evidence = evidenceCatalog(first)

    const left = prepareStructuredProductQualificationProfileIngestion({
      profile: first, effectiveAt: '2026-08-07T00:00:00.000Z', evidence,
    })
    const right = prepareStructuredProductQualificationProfileIngestion({
      profile: second, effectiveAt: '2026-08-07T00:00:00.000Z', evidence: [...evidence].reverse(),
    })

    expect(right).toEqual(left)
  })

  it('accepts a Xiwei-produced NOT_APPLICABLE fact that carries its cited evidence closure', () => {
    const profile = draft()
    profile.capabilities.odm = {
      state: 'NOT_APPLICABLE',
      evidenceRefs: ['ev-na'],
      reason: 'The offer sheet explicitly states ODM does not apply.',
      confidence: 0.8,
      observedAt: '2026-07-01T00:00:00.000Z',
      expiresAt: '2027-01-01T00:00:00.000Z',
    }
    profile.evidenceRefs.push('ev-na')

    const prepared = prepareStructuredProductQualificationProfileIngestion({
      profile,
      effectiveAt: '2026-08-07T00:00:00.000Z',
      evidence: evidenceCatalog(profile),
    })

    expect(prepared.draft.capabilities.odm).toMatchObject({
      state: 'NOT_APPLICABLE',
      evidenceRefs: ['ev-na'],
      confidence: 0.8,
      observedAt: '2026-07-01T00:00:00.000Z',
      expiresAt: '2027-01-01T00:00:00.000Z',
    })
    expect('value' in prepared.draft.capabilities.odm).toBe(false)
  })

  it('still rejects NOT_APPLICABLE facts that carry a value, derivation, or contradiction', () => {
    const withValue = draft()
    withValue.capabilities.odm = {
      state: 'NOT_APPLICABLE', value: true, evidenceRefs: ['ev-na'], reason: 'A value is ambiguous.',
    }
    const withDerivation = draft()
    withDerivation.capabilities.odm = {
      state: 'NOT_APPLICABLE', evidenceRefs: ['ev-na'], reason: 'A derivation is ambiguous.',
      derivation: { ruleId: 'rule/1', inputEvidenceRefs: ['ev-na'] },
    }
    const withContradiction = draft()
    withContradiction.capabilities.odm = {
      state: 'NOT_APPLICABLE', evidenceRefs: ['ev-na'], reason: 'A contradiction is ambiguous.',
      contradiction: { evidenceRefs: ['ev-na'], reason: 'Conflicting.' },
    }

    for (const profile of [withValue, withDerivation, withContradiction]) {
      profile.evidenceRefs.push('ev-na')
      expect(() => prepareStructuredProductQualificationProfileIngestion({
        profile,
        effectiveAt: '2026-08-07T00:00:00.000Z',
        evidence: evidenceCatalog(profile),
      })).toThrow('STRUCTURED_PROFILE_NOT_APPLICABLE_METADATA_FORBIDDEN')
    }
  })
})

function evidenceCatalog(profile: ProductQualificationProfileDraft) {
  const ids = new Set([
    ...profile.evidenceRefs,
    ...profile.unstructuredEvidenceRefs,
    ...Object.values(profile.identity).flatMap((fact) => fact.evidenceRefs),
    ...Object.values(profile.capabilities).flatMap((fact) => [
      ...fact.evidenceRefs, ...(fact.derivation?.inputEvidenceRefs ?? []), ...(fact.contradiction?.evidenceRefs ?? []),
    ]),
  ])
  return [...ids].map((id) => ({ id, tenantId: profile.tenantId, referenceKind: 'CANONICAL_EXTERNAL' as const }))
}

function draft(): ProductQualificationProfileDraft {
  const unknownStrings = () => unknownProfileFact<string[]>('No structured value is available.')
  const unknownBoolean = () => unknownProfileFact<boolean>('No structured value is available.')
  return {
    tenantId: 'tenant-a', productId: 'product-a', profileVersion: 'seller-profile/1',
    identity: {
      canonicalName: observedProfileFact('Industrial Robot', ['ev-name']),
      aliases: unknownStrings(), productFamilies: unknownStrings(), hsCodes: unknownStrings(),
      applications: unknownStrings(), industries: unknownStrings(),
    },
    capabilities: {
      certifications: unknownStrings(), materials: unknownStrings(),
      specifications: unknownProfileFact('Specifications are unknown.'),
      oem: unknownBoolean(), odm: unknownBoolean(), privateLabel: unknownBoolean(), customization: unknownBoolean(),
    },
    commercial: {
      minimumOrderQuantity: unknownProfileFact('MOQ is unknown.'),
      viableOrderSize: unknownProfileFact('Order size is unknown.'),
      annualCapacity: unknownProfileFact('Capacity is unknown.'),
      leadTimeDays: unknownProfileFact('Lead time is unknown.'),
    },
    markets: { targetCountries: unknownStrings(), excludedCountries: unknownStrings(), targetRegions: unknownStrings() },
    buyerTargeting: {
      preferredArchetypes: unknownStrings(), acceptableArchetypes: unknownStrings(), excludedArchetypes: unknownStrings(),
    },
    disqualifiers: {
      mandatoryCertifications: unknownStrings(), unsupportedMarkets: unknownStrings(),
      incompatibleBuyerTypes: unknownStrings(), other: unknownStrings(),
    },
    evidenceRefs: ['ev-name', 'ev-prose'],
    unstructuredEvidenceRefs: ['ev-prose'],
  }
}
