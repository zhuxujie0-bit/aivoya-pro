import { describe, expect, it } from 'vitest'

import {
  CanonicalQualificationAssemblyError,
  assembleCanonicalQualificationInput,
  type CanonicalQualificationAssemblySource,
} from './canonical-input-assembler.js'
import { evaluateQualificationV2 } from './qualification-v2.js'

const AT = '2026-08-07T00:00:00.000Z'

describe('CanonicalQualificationInputAssembler', () => {
  it('assembles a realistic product and buyer using only cited structured facts', () => {
    const result = assembleCanonicalQualificationInput(source())

    expect(result.input).toMatchObject({
      tenantId: 'tenant-a',
      companyId: 'company-a',
      productQualificationProfileVersion: 'product-a/3/knowledge-abcd',
      signals: {
        buyerProductFit: {
          productIdentity: { value: 1, matchType: 'exact_hs_or_trade' },
          missingRequiredCapability: false,
        },
        companyIdentity: { businessClosed: false, conflicts: [] },
        contactConfidence: { present: true },
        compliance: { suppressed: false, hardBounce: false, complaint: false },
      },
    })
    expect(result.input.evidence.map(({ referenceKind }) => referenceKind)).toContain('canonical')
    expect(result.warnings).toContain('suppression_absence_is_not_consent')
    expect(result.input.signals.buyerProductFit.productIdentity.evidenceIds).toHaveLength(3)
    expect(result.input.signals.buyerProductFit.productIdentity.evidenceIds).toEqual(
      expect.arrayContaining(['knowledge-evidence-product', expect.stringMatching(/^legacy-scoped:/)]),
    )
  })

  it('leaves missing product evidence unsupported instead of inventing fit', () => {
    const input = source()
    input.profile.hsCodes = undefined
    input.profile.canonicalNames = undefined

    const result = assembleCanonicalQualificationInput(input)

    expect(result.input.signals.buyerProductFit.productIdentity).toMatchObject({ value: 0, matchType: 'none' })
    expect(result.warnings).toContain('product_identity_evidence_missing')
  })

  it('leaves missing timing evidence at zero and reports every unavailable timing family', () => {
    const input = source()
    input.buyer.trade = undefined

    const result = assembleCanonicalQualificationInput(input)

    expect(result.input.signals.purchaseTiming.shipmentRecency.value).toBe(0)
    expect(result.input.signals.purchaseTiming.frequencyTrend.value).toBe(0)
    expect(result.warnings).toContain('purchase_timing_evidence_missing')
  })

  it('preserves contradictory identity evidence for Qualification V2', () => {
    const input = source()
    input.buyer.company.conflicts = [{
      field: 'domain',
      severity: 'high',
      resolution: 'needs_enrichment',
      evidenceKeys: ['company-domain', 'company-name'],
      explanation: 'Provider records resolve to different domains.',
    }]

    const result = assembleCanonicalQualificationInput(input)

    expect(result.input.signals.companyIdentity.conflicts).toEqual([
      expect.objectContaining({ field: 'domain', resolution: 'needs_enrichment' }),
    ])
    expect(evaluateQualificationV2(result.input).decision).toBe('NEEDS_ENRICHMENT')
  })

  it('represents a company with no contact without manufacturing contact evidence', () => {
    const input = source()
    input.buyer.contact = undefined

    const result = assembleCanonicalQualificationInput(input)

    expect(result.input.signals.contactConfidence.present).toBe(false)
    expect(result.input.signals.contactConfidence.verifiedReachableChannels.evidenceIds).toEqual([])
    expect(result.warnings).toContain('contact_evidence_missing')
  })

  it('assembles suppression, bounce, complaint, and unsubscribe as explicit gate evidence', () => {
    const input = source()
    input.buyer.suppression = [
      { kind: 'unsubscribe', channel: 'email', evidenceKey: 'unsubscribe' },
      { kind: 'hard_bounce', channel: 'email', evidenceKey: 'bounce' },
      { kind: 'complaint', channel: 'email', evidenceKey: 'complaint' },
    ]

    const result = assembleCanonicalQualificationInput(input)
    const scored = evaluateQualificationV2(result.input)

    expect(result.input.signals.compliance).toMatchObject({
      suppressed: true,
      hardBounce: true,
      complaint: true,
      prohibitedOutreach: true,
    })
    expect(result.suppressionEvidenceRefs).toHaveLength(3)
    expect(scored.decision).toBe('REJECTED')
    expect(scored.hardFailureFacts).toEqual(expect.arrayContaining(['suppressed', 'hard_bounce', 'complaint']))
  })

  it('retains expired evidence and warns when freshness metadata is missing', () => {
    const input = source()
    input.evidence.find(({ key }) => key === 'trade')!.expiresAt = '2026-08-01T00:00:00.000Z'
    input.evidence.find(({ key }) => key === 'contact')!.freshnessRequired = true
    input.evidence.find(({ key }) => key === 'contact')!.expiresAt = undefined

    const result = assembleCanonicalQualificationInput(input)

    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining('expired_evidence:'),
      expect.stringContaining('freshness_metadata_missing:'),
    ]))
  })

  it('rejects records from another tenant and names the inconsistent records', () => {
    const input = source()
    input.buyer.tenantId = 'tenant-b'

    expect(() => assembleCanonicalQualificationInput(input)).toThrowError(
      new CanonicalQualificationAssemblyError('TENANT_MISMATCH', ['buyer:company-a']),
    )
  })

  it('marks legacy-only evidence non-canonical while retaining canonical PostgreSQL IDs', () => {
    const result = assembleCanonicalQualificationInput(source())
    const canonical = result.input.evidence.find(({ id }) => id === 'knowledge-evidence-product')
    const legacy = result.input.evidence.find(({ sourceId }) => sourceId === 'trade-row-1')

    expect(canonical?.referenceKind).toBe('canonical')
    expect(legacy).toMatchObject({ referenceKind: 'legacy_scoped' })
    expect(legacy?.id).toMatch(/^legacy-scoped:[a-f0-9]{64}$/)
  })

  it('canonicalizes equivalent evidence and signal arrays before fingerprinting', () => {
    const firstSource = source()
    const secondSource = structuredClone(firstSource)
    secondSource.evidence.reverse()
    secondSource.profile.hsCodes!.evidenceKeys.reverse()
    secondSource.buyer.trade!.matchedHsCodes!.evidenceKeys.reverse()

    const first = assembleCanonicalQualificationInput(firstSource)
    const second = assembleCanonicalQualificationInput(secondSource)

    expect(second.input).toEqual(first.input)
    expect(evaluateQualificationV2(second.input).inputFingerprint)
      .toBe(evaluateQualificationV2(first.input).inputFingerprint)
  })
})

function source(): CanonicalQualificationAssemblySource {
  return {
    tenantId: 'tenant-a',
    evaluatedAt: AT,
    profile: {
      tenantId: 'tenant-a',
      productId: 'product-a',
      profileVersion: 'product-a/3/knowledge-abcd',
      canonicalNames: fact(['industrial bearing'], ['product-name']),
      hsCodes: fact(['848210'], ['product-hs']),
      applications: fact(['industrial motion'], ['product-application']),
      technicalCapabilities: fact(['iso 9001'], ['product-technical']),
      certifications: fact(['iso 9001'], ['product-technical']),
      buyerArchetypes: fact(['distributor'], ['product-archetype']),
      minimumOrderQuantity: fact(100, ['product-commercial']),
      annualCapacity: fact(100_000, ['product-capacity']),
      supportedGeographies: fact(['US'], ['product-market']),
    },
    buyer: {
      tenantId: 'tenant-a',
      buyerId: 'buyer-a',
      leadId: 'lead-a',
      company: {
        id: 'company-a',
        name: fact('Acme Bearings', ['company-name']),
        aliases: fact(['Acme Bearing Co'], ['company-name']),
        domain: fact('acme.example', ['company-domain']),
        phone: fact('+1 555 0100', ['company-phone']),
        address: fact('1 Main St', ['company-address']),
        geography: fact('US', ['company-address']),
        category: fact('distributor', ['company-category']),
        buyerType: fact('distributor', ['company-category']),
        operatingStatus: fact('operating', ['company-status']),
        websiteOwned: fact(true, ['company-domain']),
        providerIdentifiers: fact(['outscraper:1', 'importyeti:2'], ['company-name', 'company-domain']),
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
        id: 'contact-a',
        fullName: fact('Pat Buyer', ['contact']),
        title: fact('Procurement Director', ['contact']),
        employmentDomainMatch: fact(true, ['contact']),
        email: fact('pat@acme.example', ['contact']),
        emailVerification: fact('verified', ['email-verification']),
        verifiedAt: fact('2026-08-01T00:00:00.000Z', ['email-verification']),
        sourceCount: fact(2, ['contact', 'email-verification']),
      },
      suppression: [],
      legacy: {
        searchLead: { credibility: 85, maturity: 90, priority: 87, reasons: ['legacy fixture'] },
        crm: { ruleVersion: 'lead-scoring/v1', credibility: 90, maturity: 80, priority: 86 },
      },
    },
    evidence: [
      evidence('product-name', 'product-name', { canonicalId: 'knowledge-evidence-product' }),
      evidence('product-hs', 'product-hs'),
      evidence('product-application', 'product-application'),
      evidence('product-technical', 'product-technical'),
      evidence('product-archetype', 'product-archetype'),
      evidence('product-commercial', 'product-commercial'),
      evidence('product-capacity', 'product-capacity'),
      evidence('product-market', 'product-market'),
      evidence('trade', 'trade-row-1', { providerId: 'importyeti', freshnessRequired: true, expiresAt: '2026-09-01T00:00:00.000Z' }),
      evidence('company-name', 'company-row-1', { providerId: 'outscraper' }),
      evidence('company-domain', 'domain-row-1', { providerId: 'outscraper' }),
      evidence('company-phone', 'phone-row-1', { providerId: 'outscraper' }),
      evidence('company-address', 'address-row-1', { providerId: 'outscraper' }),
      evidence('company-category', 'category-row-1', { providerId: 'outscraper' }),
      evidence('company-status', 'status-row-1', { providerId: 'outscraper' }),
      evidence('contact', 'apollo-person-1', { providerId: 'apollo', freshnessRequired: true, expiresAt: '2026-09-01T00:00:00.000Z' }),
      evidence('email-verification', 'zerobounce-1', { providerId: 'zerobounce', freshnessRequired: true, expiresAt: '2026-09-01T00:00:00.000Z' }),
      evidence('unsubscribe', 'unsubscribe-1', { providerId: 'interaction' }),
      evidence('bounce', 'bounce-1', { providerId: 'interaction' }),
      evidence('complaint', 'complaint-1', { providerId: 'interaction' }),
    ],
  }
}

function fact<T>(value: T, evidenceKeys: string[]) {
  return { value, evidenceKeys }
}

function evidence(
  key: string,
  sourceId: string,
  overrides: Partial<CanonicalQualificationAssemblySource['evidence'][number]> = {},
): CanonicalQualificationAssemblySource['evidence'][number] {
  return {
    key,
    tenantId: 'tenant-a',
    legacyId: `legacy-${key}`,
    providerId: 'manual',
    sourceId,
    claim: `Evidence for ${key}.`,
    capturedAt: '2026-08-01T00:00:00.000Z',
    observedAt: '2026-08-01T00:00:00.000Z',
    confidence: 0.95,
    ...overrides,
  }
}
