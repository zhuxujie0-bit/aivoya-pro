import { describe, expect, it } from 'vitest'

import {
  buildProductQualificationProfileVersion,
  canonicalizeProfileString,
  canonicalizeProfileStringList,
  computeProductQualificationProfileSemanticFingerprint,
  createProductQualificationProfile,
  observedProfileFact,
  unknownProfileFact,
  type ProductQualificationProfileDraft,
} from './product-qualification-profile.js'

describe('ProductQualificationProfile V2.1', () => {
  it('creates a version-bound structured profile whose assertions retain canonical evidence', () => {
    const profile = createProductQualificationProfile(completeDraft())

    expect(profile).toMatchObject({
      tenantId: 'tenant-a',
      productId: 'product-a',
      profileVersion: '2.1.0',
      identity: {
        canonicalName: {
          state: 'OBSERVED',
          value: 'Industrial Bearing',
          evidenceRefs: ['ev-product-name'],
        },
      },
    })
    expect(profile.profileFingerprint).toMatch(/^[a-f0-9]{64}$/)
  })

  it('keeps unsupported structured facts UNKNOWN instead of extracting them from prose evidence', () => {
    const draft = completeDraft()
    draft.capabilities.certifications = unknownProfileFact('Only unstructured product prose is available.', {
      suggestedEvidenceType: 'structured_certification_record',
    })
    draft.unstructuredEvidenceRefs = ['ev-prose-certification']

    const profile = createProductQualificationProfile(draft)

    expect(profile.capabilities.certifications).toEqual({
      state: 'UNKNOWN',
      evidenceRefs: [],
      reason: 'Only unstructured product prose is available.',
      suggestedEvidenceType: 'structured_certification_record',
    })
    expect(profile.unstructuredEvidenceRefs).toEqual(['ev-prose-certification'])
  })

  it('canonicalizes set-like values and evidence references before fingerprinting', () => {
    const first = completeDraft()
    first.identity.aliases = observedProfileFact(['Bearing B', 'Bearing A'], ['ev-b', 'ev-a'])
    const second = structuredClone(first)
    second.identity.aliases.value?.reverse()
    second.identity.aliases.evidenceRefs.reverse()
    second.evidenceRefs.reverse()

    const firstProfile = createProductQualificationProfile(first)
    const secondProfile = createProductQualificationProfile(second)

    expect(secondProfile).toEqual(firstProfile)
    expect(secondProfile.profileFingerprint).toBe(firstProfile.profileFingerprint)
  })

  it('changes the profile fingerprint when the profile version changes even if facts are identical', () => {
    const first = completeDraft()
    const second = structuredClone(first)
    second.profileVersion = '2.1.1'

    expect(createProductQualificationProfile(second).profileFingerprint)
      .not.toBe(createProductQualificationProfile(first).profileFingerprint)
  })

  it('deduplicates a semantically identical next version without changing V2.1 fingerprint behavior', () => {
    const previous = createProductQualificationProfile(completeDraft())
    const reordered = completeDraft()
    reordered.identity.aliases.value?.reverse()
    reordered.evidenceRefs.reverse()

    const built = buildProductQualificationProfileVersion({
      draft: { ...reordered, profileVersion: '2.1.1' },
      previous: {
        profile: previous,
        semanticFingerprint: computeProductQualificationProfileSemanticFingerprint(previous, evidenceCatalog()),
      },
      effectiveAt: '2026-08-08T00:00:00.000Z',
      evidence: evidenceCatalog(),
    })

    expect(built.status).toBe('UNCHANGED')
    expect(built.profile).toEqual(previous)
    expect(built.semanticFingerprint)
      .toBe(computeProductQualificationProfileSemanticFingerprint(previous, evidenceCatalog()))
  })

  it('creates a changed immutable profile version and preserves assertion freshness timestamps', () => {
    const previous = createProductQualificationProfile(completeDraft())
    const changed = completeDraft()
    changed.profileVersion = '2.1.1'
    changed.commercial.minimumOrderQuantity = observedProfileFact(1_000, ['ev-commercial'], {
      observedAt: '2026-08-07T00:00:00.000Z',
      expiresAt: '2027-08-07T00:00:00.000Z',
    })

    const built = buildProductQualificationProfileVersion({
      draft: changed,
      previous: {
        profile: previous,
        semanticFingerprint: computeProductQualificationProfileSemanticFingerprint(previous, evidenceCatalog()),
      },
      effectiveAt: '2026-08-08T00:00:00.000Z',
      evidence: evidenceCatalog(),
    })

    expect(built.status).toBe('CREATED')
    expect(built.profile.profileVersion).toBe('2.1.1')
    expect(built.profile.commercial.minimumOrderQuantity).toMatchObject({
      state: 'OBSERVED', value: 1_000,
      observedAt: '2026-08-07T00:00:00.000Z',
      expiresAt: '2027-08-07T00:00:00.000Z',
    })
    expect(built.semanticFingerprint)
      .not.toBe(computeProductQualificationProfileSemanticFingerprint(previous, evidenceCatalog()))
  })

  it('rejects evidence descriptors owned by another tenant', () => {
    expect(() => buildProductQualificationProfileVersion({
      draft: completeDraft(),
      effectiveAt: '2026-08-08T00:00:00.000Z',
      evidence: evidenceCatalog().map((item) => ({ ...item, tenantId: 'tenant-b' })),
    })).toThrow('PRODUCT_QUALIFICATION_PROFILE_EVIDENCE_TENANT_MISMATCH')
  })

  it('treats canonical evidence provenance changes as a new semantic version', () => {
    const previous = createProductQualificationProfile(completeDraft())
    const evidence = evidenceCatalog()
    evidence[0] = { ...evidence[0]!, referenceKind: 'KNOWLEDGE_EVIDENCE' }

    const built = buildProductQualificationProfileVersion({
      draft: { ...completeDraft(), profileVersion: '2.1.1' },
      previous: {
        profile: previous,
        semanticFingerprint: computeProductQualificationProfileSemanticFingerprint(previous, evidenceCatalog()),
      },
      effectiveAt: '2026-08-08T00:00:00.000Z',
      evidence,
    })

    expect(built.status).toBe('CREATED')
  })

  it('exposes canonical string helpers that collapse whitespace and dedupe case variants deterministically', () => {
    expect(canonicalizeProfileString('  Aurora   5000 ')).toBe('Aurora 5000')
    expect(canonicalizeProfileStringList(['Robot B', 'robot a', 'Robot B', 'Robot A']))
      .toEqual(['Robot A', 'Robot B'])
    expect(canonicalizeProfileStringList(['Robot A', 'robot a', 'Robot B']))
      .toEqual(canonicalizeProfileStringList(['Robot B', 'robot a', 'Robot A']))
  })
})

function evidenceCatalog() {
  return [
    'ev-product-name', 'ev-product', 'ev-capability', 'ev-spec',
    'ev-commercial', 'ev-capacity', 'ev-lead-time',
  ].map((id) => ({ id, tenantId: 'tenant-a', referenceKind: 'CANONICAL_EXTERNAL' as const }))
}

function completeDraft(): ProductQualificationProfileDraft {
  const observedStrings = (values: string[], evidence = 'ev-product') => observedProfileFact(values, [evidence])
  const observedBoolean = (value: boolean) => observedProfileFact(value, ['ev-capability'])
  return {
    tenantId: 'tenant-a',
    productId: 'product-a',
    profileVersion: '2.1.0',
    identity: {
      canonicalName: observedProfileFact('Industrial Bearing', ['ev-product-name']),
      aliases: observedStrings(['Bearing A']),
      productFamilies: observedStrings(['Ball Bearing']),
      hsCodes: observedStrings(['848210']),
      applications: observedStrings(['Industrial Motion']),
      industries: observedStrings(['Industrial Equipment']),
    },
    capabilities: {
      certifications: observedStrings(['ISO 9001']),
      materials: observedStrings(['Chrome Steel']),
      specifications: observedProfileFact([{ key: 'boreDiameter', value: '20', unit: 'mm' }], ['ev-spec']),
      oem: observedBoolean(true),
      odm: observedBoolean(false),
      privateLabel: observedBoolean(true),
      customization: observedBoolean(true),
    },
    commercial: {
      minimumOrderQuantity: observedProfileFact(100, ['ev-commercial']),
      viableOrderSize: observedProfileFact({ minimum: 100, maximum: 10_000 }, ['ev-commercial']),
      annualCapacity: observedProfileFact(100_000, ['ev-capacity']),
      leadTimeDays: observedProfileFact({ minimum: 14, maximum: 45 }, ['ev-lead-time']),
    },
    markets: {
      targetCountries: observedStrings(['US']),
      excludedCountries: observedStrings(['Restricted Market']),
      targetRegions: observedStrings(['North America']),
    },
    buyerTargeting: {
      preferredArchetypes: observedStrings(['distributor']),
      acceptableArchetypes: observedStrings(['manufacturer']),
      excludedArchetypes: observedStrings(['consumer']),
    },
    disqualifiers: {
      mandatoryCertifications: observedStrings(['ISO 9001']),
      unsupportedMarkets: observedStrings(['Restricted Market']),
      incompatibleBuyerTypes: observedStrings(['consumer']),
      other: observedStrings([]),
    },
    evidenceRefs: [
      'ev-product-name', 'ev-product', 'ev-capability', 'ev-spec', 'ev-commercial', 'ev-capacity', 'ev-lead-time',
    ],
    unstructuredEvidenceRefs: [],
  }
}
