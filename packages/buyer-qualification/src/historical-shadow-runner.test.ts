import { describe, expect, it } from 'vitest'

import type {
  CanonicalBuyerSource,
  CanonicalProductProfileSource,
  CanonicalSourceEvidence,
  ProvenancedValue,
} from './canonical-input-assembler.js'
import {
  runHistoricalQualificationShadow,
  serializeHistoricalShadowReportCsv,
  serializeHistoricalShadowReportJson,
  type HistoricalQualificationReadRepository,
} from './historical-shadow-runner.js'

const AT = '2026-08-07T00:00:00.000Z'

describe('historical Qualification V2 shadow runner', () => {
  it('runs one explicitly scoped buyer and explains legacy/V2 agreement', async () => {
    const repository = readRepository([buyer('tenant-a', 'buyer-a')])

    const report = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      buyerId: 'buyer-a',
      evaluatedAt: AT,
      repository,
    })

    expect(report.records).toHaveLength(1)
    expect(report.records[0]).toMatchObject({
      identity: { tenantId: 'tenant-a', productId: 'product-a', buyerId: 'buyer-a' },
      legacy: { searchLead: { priority: 88 } },
      qualificationV2: { decision: 'PRIORITY', overall: 100 },
      comparison: {
        category: 'LEGACY_AND_V2_AGREE_HIGH',
        comparedAgainst: 'search_lead_priority',
        comparisonKind: 'directional_only',
      },
    })
    expect(report.records[0]?.qualificationV2.passedGates.length).toBeGreaterThan(0)
    expect(report.records[0]?.qualificationV2.failedGates).toEqual([])
  })

  it('keeps a tenant-mismatched buyer out of the successful batch', async () => {
    const repository = readRepository([
      buyer('tenant-a', 'buyer-a'),
      buyer('tenant-b', 'buyer-b'),
    ])

    const report = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      limit: 2,
      evaluatedAt: AT,
      repository,
    })

    expect(report.records.map(({ identity }) => identity.buyerId)).toEqual(['buyer-a'])
    expect(report.failures).toEqual([{
      buyerId: 'buyer-b',
      code: 'TENANT_MISMATCH',
      reasons: ['buyer:company-b'],
    }])
  })

  it('classifies a legacy-high suppressed buyer as LEGACY_HIGH_V2_REJECTED', async () => {
    const suppressed = buyer('tenant-a', 'buyer-suppressed')
    suppressed.buyer.suppression = [{ kind: 'unsubscribe', channel: 'email', evidenceKey: 'suppression' }]

    const report = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      buyerId: 'buyer-suppressed',
      evaluatedAt: AT,
      repository: readRepository([suppressed]),
    })

    expect(report.records[0]?.comparison.category).toBe('LEGACY_HIGH_V2_REJECTED')
    expect(report.records[0]?.comparison.reasonCategories).toContain('suppression_or_compliance_gate')
    expect(report.records[0]?.qualificationV2.failedGates).toContain('compliance')
    expect(report.records[0]?.qualificationV2.evidenceReferences).toContain('canonical-suppression')
  })

  it('reports insufficient evidence instead of forcing a numeric comparison', async () => {
    const sparse = buyer('tenant-a', 'buyer-sparse')
    sparse.buyer.trade = undefined
    sparse.buyer.contact = undefined
    sparse.buyer.legacy = undefined

    const report = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      buyerId: 'buyer-sparse',
      evaluatedAt: AT,
      repository: readRepository([sparse]),
    })

    expect(report.records[0]?.comparison.category).toBe('INSUFFICIENT_EVIDENCE')
    expect(report.records[0]?.qualificationV2.missingEvidenceWarnings).toEqual(expect.arrayContaining([
      'purchase_timing_evidence_missing',
      'contact_evidence_missing',
    ]))
  })

  it('generates deterministic JSON with complete review fields', async () => {
    const report = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      limit: 1,
      evaluatedAt: AT,
      repository: readRepository([buyer('tenant-a', 'buyer-a')]),
    })

    const first = serializeHistoricalShadowReportJson(report)
    const second = serializeHistoricalShadowReportJson(structuredClone(report))
    const parsed = JSON.parse(first) as Record<string, unknown>

    expect(second).toBe(first)
    expect(parsed).toMatchObject({ mode: 'READ_ONLY_HISTORICAL_SHADOW', tenantId: 'tenant-a' })
    expect(first).toContain('inputFingerprint')
    expect(first).toContain('reasonCategories')
  })

  it('generates one reviewable CSV row per successful buyer with escaped explanations', async () => {
    const record = buyer('tenant-a', 'buyer-a')
    record.buyer.legacy!.searchLead!.reasons = ['Verified, but directional only']
    const report = await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      limit: 1,
      evaluatedAt: AT,
      repository: readRepository([record]),
    })

    const csv = serializeHistoricalShadowReportCsv(report)
    const lines = csv.trim().split('\n')

    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('v2_buyer_product_fit')
    expect(lines[0]).toContain('failed_gates')
    expect(lines[1]).toContain('LEGACY_AND_V2_AGREE_HIGH')
    expect(lines[1]).toContain('"Verified, but directional only"')
  })

  it('has no persistence capability and does not mutate repository records', async () => {
    const records = [buyer('tenant-a', 'buyer-a')]
    const before = structuredClone(records)
    const repository = readRepository(records)

    await runHistoricalQualificationShadow({
      tenantId: 'tenant-a',
      productId: 'product-a',
      limit: 1,
      evaluatedAt: AT,
      repository,
    })

    expect(records).toEqual(before)
    expect(Object.keys(repository).sort()).toEqual(['getProductProfile', 'listBuyers'])
  })
})

function readRepository(records: HistoricalBuyerFixture[]): HistoricalQualificationReadRepository {
  return {
    async getProductProfile({ tenantId, productId }) {
      return {
        profile: profile(tenantId, productId),
        evidence: productEvidence(tenantId),
      }
    },
    async listBuyers({ buyerId, limit }) {
      return records.filter((record) => !buyerId || record.buyer.buyerId === buyerId).slice(0, limit)
    },
  }
}

interface HistoricalBuyerFixture {
  buyer: CanonicalBuyerSource
  evidence: CanonicalSourceEvidence[]
}

function buyer(tenantId: string, buyerId: string): HistoricalBuyerFixture {
  const suffix = buyerId.replace('buyer-', '')
  return {
    buyer: {
      tenantId,
      buyerId,
      leadId: `lead-${suffix}`,
      company: {
        id: `company-${suffix}`,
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
        id: `contact-${suffix}`,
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
        crm: { ruleVersion: 'lead-scoring/v1', credibility: 90, maturity: 85, priority: 87 },
      },
    },
    evidence: [
      evidence(tenantId, 'company', `company-${suffix}`),
      evidence(tenantId, 'trade', `trade-${suffix}`, { providerId: 'importyeti', expiresAt: '2026-09-01T00:00:00.000Z' }),
      evidence(tenantId, 'contact', `contact-${suffix}`, { providerId: 'zerobounce', expiresAt: '2026-09-01T00:00:00.000Z' }),
      evidence(tenantId, 'suppression', `suppression-${suffix}`, { canonicalId: 'canonical-suppression', providerId: 'suppression' }),
    ],
  }
}

function profile(tenantId: string, productId: string): CanonicalProductProfileSource {
  return {
    tenantId,
    productId,
    profileVersion: `${productId}/1/knowledge-abcd`,
    canonicalNames: fact(['industrial bearing'], ['product']),
    hsCodes: fact(['848210'], ['product']),
    applications: fact(['industrial motion'], ['product']),
    technicalCapabilities: fact(['iso 9001'], ['product']),
    certifications: fact(['iso 9001'], ['product']),
    buyerArchetypes: fact(['distributor'], ['product']),
    minimumOrderQuantity: fact(100, ['product']),
    annualCapacity: fact(100_000, ['product']),
    supportedGeographies: fact(['US'], ['product']),
  }
}

function productEvidence(tenantId: string): CanonicalSourceEvidence[] {
  return [evidence(tenantId, 'product', 'product-source', { canonicalId: 'canonical-product', providerId: 'knowledge' })]
}

function evidence(
  tenantId: string,
  key: string,
  sourceId: string,
  overrides: Partial<CanonicalSourceEvidence> = {},
): CanonicalSourceEvidence {
  return {
    key,
    tenantId,
    legacyId: `legacy-${key}`,
    providerId: 'outscraper',
    sourceId,
    claim: `Evidence for ${key}.`,
    capturedAt: '2026-08-01T00:00:00.000Z',
    observedAt: '2026-08-01T00:00:00.000Z',
    confidence: 0.95,
    ...overrides,
  }
}

function fact<T>(value: T, evidenceKeys: string[]): ProvenancedValue<T> {
  return { value, evidenceKeys }
}
