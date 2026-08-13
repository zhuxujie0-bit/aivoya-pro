import { describe, expect, it } from 'vitest'

import {
  assembleCanonicalQualificationV21Input,
  type CanonicalQualificationV21AssemblySource,
} from './canonical-input-assembler-v2-1.js'
import {
  createProductQualificationProfile,
  notApplicableProfileFact,
  observedProfileFact,
  unknownProfileFact,
  type ProductQualificationProfileDraft,
} from './product-qualification-profile.js'
import { evaluateQualificationV21 } from './qualification-v2-1.js'
import { CanonicalQualificationAssemblyError } from './canonical-input-assembler.js'

describe('Canonical Qualification V2.1 input assembler', () => {
  it('assembles explicit structured profile facts without collapsing unknown fields to false', () => {
    const source = assemblySource()
    source.profile = createProductQualificationProfile({
      ...profileDraft(),
      capabilities: {
        ...profileDraft().capabilities,
        certifications: unknownProfileFact('No structured certification register exists.', {
          suggestedEvidenceType: 'structured_certification_record',
        }),
      },
    })

    const assembly = assembleCanonicalQualificationV21Input(source)
    const result = evaluateQualificationV21(assembly.input)

    expect(assembly.input.signals.buyerProductFit.technicalCompatibility).toMatchObject({
      state: 'UNKNOWN',
    })
    expect(assembly.input.signals.buyerProductFit.technicalCompatibility).not.toHaveProperty('value')
    expect(assembly.input.signals.buyerProductFit.missingRequiredCapability.state).toBe('UNKNOWN')
    expect(result.hardFailureFacts).not.toContain('missing_required_capability')
    expect(result.decision).toBe('NEEDS_ENRICHMENT')
  })

  it('creates a confirmed hard failure only when structured certifications prove a mandatory gap', () => {
    const source = assemblySource()
    source.profile = createProductQualificationProfile({
      ...profileDraft(),
      capabilities: {
        ...profileDraft().capabilities,
        certifications: observedProfileFact(['ISO 9001'], ['ev-profile']),
      },
      disqualifiers: {
        ...profileDraft().disqualifiers,
        mandatoryCertifications: observedProfileFact(['ISO 9001', 'CE'], ['ev-profile']),
      },
    })

    const result = evaluateQualificationV21(assembleCanonicalQualificationV21Input(source).input)

    expect(result.hardFailureFacts).toContain('missing_required_capability')
    expect(result.decision).toBe('REJECTED')
  })

  it('binds the exact profile version and fingerprint into deterministic scoring input', () => {
    const source = assemblySource()
    const first = assembleCanonicalQualificationV21Input(source)
    const reordered = structuredClone(source)
    reordered.evidence.reverse()
    reordered.profile.evidenceRefs.reverse()
    const second = assembleCanonicalQualificationV21Input(reordered)

    expect(first.input.productQualificationProfileVersion).toBe(source.profile.profileVersion)
    expect(first.input.productQualificationProfileFingerprint).toBe(source.profile.profileFingerprint)
    expect(evaluateQualificationV21(second.input).inputFingerprint)
      .toBe(evaluateQualificationV21(first.input).inputFingerprint)
  })

  it('uses an observed canonical product name even when optional aliases and HS codes are unknown', () => {
    const source = assemblySource()
    const draft = profileDraft()
    draft.identity.aliases = unknownProfileFact('Aliases are not stored.')
    draft.identity.productFamilies = unknownProfileFact('Product families are not stored.')
    draft.identity.hsCodes = unknownProfileFact('HS codes are not stored.')
    source.profile = createProductQualificationProfile(draft)

    const assembly = assembleCanonicalQualificationV21Input(source)

    expect(assembly.input.signals.buyerProductFit.productIdentity).toMatchObject({
      state: 'INFERRED',
      value: 1,
    })
  })

  it('rejects a product profile from another tenant', () => {
    const source = assemblySource()
    source.profile = createProductQualificationProfile({ ...profileDraft(), tenantId: 'tenant-b' })

    expect(() => assembleCanonicalQualificationV21Input(source)).toThrowError(
      expect.objectContaining<Partial<CanonicalQualificationAssemblyError>>({ code: 'TENANT_MISMATCH' }),
    )
  })
})

function assemblySource(): CanonicalQualificationV21AssemblySource {
  return {
    tenantId: 'tenant-a',
    evaluatedAt: '2026-08-07T00:00:00.000Z',
    profile: createProductQualificationProfile(profileDraft()),
    buyer: {
      tenantId: 'tenant-a',
      buyerId: 'buyer-a',
      company: {
        id: 'company-a',
        name: fact('Acme Bearings', ['ev-company']),
        domain: fact('acme.example', ['ev-company']),
        phone: fact('+1 555 0100', ['ev-company']),
        address: fact('1 Main St', ['ev-company']),
        geography: fact('US', ['ev-company']),
        category: fact('distributor', ['ev-company']),
        buyerType: fact('distributor', ['ev-company']),
        operatingStatus: fact('operating', ['ev-company']),
        websiteOwned: fact(true, ['ev-company']),
        providerIdentifiers: fact(['provider:1'], ['ev-company']),
        conflicts: [],
      },
      trade: {
        matchedProductNames: fact(['Industrial Bearing'], ['ev-trade']),
        matchedHsCodes: fact(['848210'], ['ev-trade']),
        applications: fact(['Industrial Motion'], ['ev-trade']),
        requiredCertifications: fact(['ISO 9001'], ['ev-trade']),
        requiredMinimumOrderQuantity: fact(500, ['ev-trade']),
        requiredAnnualVolume: fact(10_000, ['ev-trade']),
        destinationGeography: fact('US', ['ev-trade']),
        latestImportAt: fact('2026-08-01T00:00:00.000Z', ['ev-trade']),
        currentShipmentCount: fact(20, ['ev-trade']),
        previousShipmentCount: fact(10, ['ev-trade']),
        replenishmentCadenceDays: fact(30, ['ev-trade']),
        sourcingTrigger: fact(true, ['ev-trade']),
        supplierAdditions: fact(1, ['ev-trade']),
        supplierRemovals: fact(1, ['ev-trade']),
      },
      contact: {
        id: 'contact-a',
        fullName: fact('Pat Buyer', ['ev-contact']),
        title: fact('Procurement Director', ['ev-contact']),
        employmentDomainMatch: fact(true, ['ev-contact']),
        email: fact('pat@acme.example', ['ev-contact']),
        emailVerification: fact('verified', ['ev-contact']),
        verifiedAt: fact('2026-08-01T00:00:00.000Z', ['ev-contact']),
        sourceCount: fact(2, ['ev-contact']),
      },
      suppression: [],
    },
    evidence: [
      evidence('ev-profile', 'knowledge', 'canonical-profile'),
      evidence('ev-company', 'outscraper'),
      evidence('ev-trade', 'trade'),
      evidence('ev-contact', 'apollo'),
    ],
  }
}

function profileDraft(): ProductQualificationProfileDraft {
  const strings = (values: string[]) => observedProfileFact(values, ['canonical-profile'])
  const naStrings = (reason: string) => notApplicableProfileFact<string[]>(reason)
  return {
    tenantId: 'tenant-a',
    productId: 'product-a',
    profileVersion: '2.1.0',
    identity: {
      canonicalName: observedProfileFact('Industrial Bearing', ['canonical-profile']),
      aliases: strings(['Bearing A']),
      productFamilies: strings(['Ball Bearing']),
      hsCodes: strings(['848210']),
      applications: strings(['Industrial Motion']),
      industries: strings(['Industrial Equipment']),
    },
    capabilities: {
      certifications: strings(['ISO 9001']),
      materials: strings(['Chrome Steel']),
      specifications: notApplicableProfileFact('No buyer specification comparison is required.'),
      oem: observedProfileFact(true, ['canonical-profile']),
      odm: observedProfileFact(false, ['canonical-profile']),
      privateLabel: observedProfileFact(true, ['canonical-profile']),
      customization: observedProfileFact(true, ['canonical-profile']),
    },
    commercial: {
      minimumOrderQuantity: observedProfileFact(100, ['canonical-profile']),
      viableOrderSize: observedProfileFact({ minimum: 100, maximum: 10_000 }, ['canonical-profile']),
      annualCapacity: observedProfileFact(100_000, ['canonical-profile']),
      leadTimeDays: observedProfileFact({ minimum: 14, maximum: 45 }, ['canonical-profile']),
    },
    markets: {
      targetCountries: strings(['US']),
      excludedCountries: strings(['Restricted Market']),
      targetRegions: strings(['North America']),
    },
    buyerTargeting: {
      preferredArchetypes: strings(['distributor']),
      acceptableArchetypes: strings(['manufacturer']),
      excludedArchetypes: strings(['consumer']),
    },
    disqualifiers: {
      mandatoryCertifications: strings(['ISO 9001']),
      unsupportedMarkets: strings(['Restricted Market']),
      incompatibleBuyerTypes: strings(['consumer']),
      other: naStrings('No other deterministic disqualifiers apply.'),
    },
    evidenceRefs: ['canonical-profile'],
    unstructuredEvidenceRefs: [],
  }
}

function fact<T>(value: T, evidenceKeys: string[]) { return { value, evidenceKeys } }

function evidence(key: string, providerId: string, canonicalId?: string) {
  return {
    key,
    tenantId: 'tenant-a',
    ...(canonicalId ? { canonicalId } : { legacyId: key }),
    providerId,
    sourceId: `source-${key}`,
    claim: `Structured evidence for ${key}.`,
    capturedAt: '2026-08-01T00:00:00.000Z',
    expiresAt: '2026-09-01T00:00:00.000Z',
    confidence: 0.95,
  }
}
