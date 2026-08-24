import { describe, expect, it, vi } from 'vitest'

import type { ProviderQueryPackageV2, SearchIntentV2 } from '@aivoya/contracts'

import {
  DEFAULT_BUYER_COHORT_PROVIDER_BUDGET,
  compileBuyerCohortProviderPlan,
  decideVariantExpansion,
  fingerprintProviderQueryPackage,
  projectProviderPackageRequest,
  type ProviderVariantYieldStats,
} from './buyer-cohort-provider-plan.js'
import {
  BuyerDiscoveryShadowOrchestrator,
  type BuyerDiscoveryProviderPort,
} from './buyer-discovery-shadow-orchestrator.js'

const STARTED_AT = '2026-08-10T08:00:00.000Z'
const COMPLETED_AT = '2026-08-10T08:02:00.000Z'

describe('compileBuyerCohortProviderPlan', () => {
  it('bounds physical trade discovery to three ImportYeti, four Outscraper, and two Apollo Organization calls', () => {
    const packages = compileBuyerCohortProviderPlan(cleaningIntent, DEFAULT_BUYER_COHORT_PROVIDER_BUDGET)

    expect(packages.filter(({ providerId }) => providerId === 'importyeti')).toHaveLength(3)
    expect(packages.filter(({ providerId }) => providerId === 'outscraper')).toHaveLength(4)
    expect(packages.filter(({ providerId }) => providerId === 'apollo_organizations')).toHaveLength(2)
    expect(packages.map(({ providerId }) => providerId)).not.toContain('apollo_people')
    expect(packages.every(({ estimatedCalls }) => estimatedCalls === 1)).toBe(true)
  })

  it('keeps ImportYeti off software discovery and honors lower per-provider call budgets', () => {
    const packages = compileBuyerCohortProviderPlan(softwareIntent, {
      ...DEFAULT_BUYER_COHORT_PROVIDER_BUDGET,
      providers: {
        importyeti: { maxCalls: 1, maxCredits: 1, estimatedCreditsPerCall: 1 },
        outscraper: { maxCalls: 2, maxCredits: 2, estimatedCreditsPerCall: 1 },
        apollo_organizations: { maxCalls: 1, maxCredits: 1, estimatedCreditsPerCall: 1 },
      },
    })

    expect(packages.filter(({ providerId }) => providerId === 'importyeti')).toHaveLength(0)
    expect(packages.filter(({ providerId }) => providerId === 'outscraper')).toHaveLength(2)
    expect(packages.filter(({ providerId }) => providerId === 'apollo_organizations')).toHaveLength(1)
  })

  it('keeps ImportYeti off a physical cohort where trade evidence is not relevant', () => {
    expect(compileBuyerCohortProviderPlan({
      ...cleaningIntent,
      buyerCohort: { ...cleaningIntent.buyerCohort, tradeEvidenceRelevant: false },
    }, DEFAULT_BUYER_COHORT_PROVIDER_BUDGET).map(({ providerId }) => providerId)).not.toContain('importyeti')
  })

  it('emits no ImportYeti package when its call and credit budgets are zero', () => {
    const packages = compileBuyerCohortProviderPlan(cleaningIntent, {
      ...DEFAULT_BUYER_COHORT_PROVIDER_BUDGET,
      providers: {
        ...DEFAULT_BUYER_COHORT_PROVIDER_BUDGET.providers,
        importyeti: { maxCalls: 0, maxCredits: 0, estimatedCreditsPerCall: 0 },
      },
    })

    expect(packages.filter(({ providerId }) => providerId === 'importyeti')).toHaveLength(0)
    expect(packages.filter(({ providerId }) => providerId === 'outscraper')).toHaveLength(4)
  })

  it('fingerprints canonical non-secret package fields reproducibly', () => {
    const left = compileBuyerCohortProviderPlan(cleaningIntent, DEFAULT_BUYER_COHORT_PROVIDER_BUDGET)
    const right = compileBuyerCohortProviderPlan(structuredClone(cleaningIntent), {
      ...DEFAULT_BUYER_COHORT_PROVIDER_BUDGET,
      providers: { ...DEFAULT_BUYER_COHORT_PROVIDER_BUDGET.providers },
    })

    expect(left).toEqual(right)
    expect(new Set(left.map(({ requestFingerprint }) => requestFingerprint)).size).toBe(left.length)
    expect(left.every((item) => fingerprintProviderQueryPackage(item) === item.requestFingerprint)).toBe(true)
  })

  it('rejects a variant left outside its model-narrowed target archetypes', () => {
    const mismatched: SearchIntentV2 = {
      ...cleaningIntent,
      buyerCohort: { ...cleaningIntent.buyerCohort, targetArchetypes: ['distributor'] },
    }

    expect(() => compileBuyerCohortProviderPlan(
      mismatched,
      DEFAULT_BUYER_COHORT_PROVIDER_BUDGET,
    )).toThrow('INVALID_BUYER_COHORT_PROVIDER_PLAN')
  })

  it('skips duplicate ImportYeti projections and selects later distinct variants to fill its call cap', () => {
    const packages = compileBuyerCohortProviderPlan({
      ...cleaningIntent,
      variants: cleaningIntent.variants.map((variant, index) => ({
        ...variant,
        productTerm: index < 3 ? 'cleaning supplies' : variant.productTerm,
      })),
    }, DEFAULT_BUYER_COHORT_PROVIDER_BUDGET)
    const importYeti = packages.filter(({ providerId }) => providerId === 'importyeti')

    expect(importYeti.map(({ variantKey }) => variantKey)).toEqual(['v1', 'v4', 'v5'])
    expect(new Set(importYeti.map((item) => JSON.stringify(projectProviderPackageRequest(item)))).size).toBe(3)
  })

  it('emits fewer ImportYeti packages when no later variant has a distinct mapped request', () => {
    const packages = compileBuyerCohortProviderPlan({
      ...cleaningIntent,
      variants: cleaningIntent.variants.map((variant) => ({
        ...variant,
        productTerm: 'cleaning supplies',
      })),
    }, DEFAULT_BUYER_COHORT_PROVIDER_BUDGET)

    expect(packages.filter(({ providerId }) => providerId === 'importyeti')).toHaveLength(1)
  })
})

describe('decideVariantExpansion', () => {
  it('expands only after completed packages when unique and high-intent yields are both below minimums', () => {
    expect(decideVariantExpansion([
      yieldStats({ providerId: 'outscraper', variantKey: 'v1', uniqueCompanies: 12, highIntentCandidates: 1 }),
      yieldStats({ providerId: 'apollo_organizations', variantKey: 'v1', uniqueCompanies: 6, highIntentCandidates: 1 }),
    ], DEFAULT_BUYER_COHORT_PROVIDER_BUDGET)).toBe('expand')

    expect(decideVariantExpansion([
      yieldStats({ providerId: 'outscraper', variantKey: 'v1', state: 'pending' }),
    ], DEFAULT_BUYER_COHORT_PROVIDER_BUDGET)).toBe('stop')
  })

  it('keeps expanding after an initial useful batch until the larger lead-pool threshold is met', () => {
    expect(decideVariantExpansion(
      yieldStats({ providerId: 'outscraper', variantKey: 'v1', uniqueCompanies: 82, highIntentCandidates: 4 }),
      DEFAULT_BUYER_COHORT_PROVIDER_BUDGET,
    )).toBe('expand')
    expect(decideVariantExpansion([
      yieldStats({ providerId: 'outscraper', variantKey: 'v1', uniqueCompanies: 5, highIntentCandidates: 12 }),
    ], DEFAULT_BUYER_COHORT_PROVIDER_BUDGET)).toBe('stop')
    expect(decideVariantExpansion([
      yieldStats({ providerId: 'outscraper', variantKey: 'v1', callsUsed: 4 }),
    ], DEFAULT_BUYER_COHORT_PROVIDER_BUDGET)).toBe('stop')
    expect(decideVariantExpansion([
      yieldStats({ providerId: 'outscraper', variantKey: 'v1', uniqueCompanies: 1, highIntentCandidates: 1 }),
    ], {
      ...DEFAULT_BUYER_COHORT_PROVIDER_BUDGET,
      providers: {
        ...DEFAULT_BUYER_COHORT_PROVIDER_BUDGET.providers,
        importyeti: { maxCalls: 0, maxCredits: 0, estimatedCreditsPerCall: 0 },
      },
    })).toBe('stop')
  })
})

describe('BuyerDiscoveryShadowOrchestrator V2 package mapping', () => {
  it('maps only the initial validated V2 package wave before yield statistics are available', async () => {
    const providers = providerPorts()
    const packages = compileBuyerCohortProviderPlan(cleaningIntent, DEFAULT_BUYER_COHORT_PROVIDER_BUDGET)
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: providers.map(({ port }) => port) })

    const result = await orchestrator.run({
      ...shadowEnvelope(),
      discoveryRequestId: '3a0c64e7-445d-47c4-b6de-ef2d4cbf497f',
      intentV2: cleaningIntent,
      providerPackagesV2: packages,
    })

    expect(result).toMatchObject({ state: 'PARTIAL', tenantId: 'tenant-a' })
    expect(providers.find(({ port }) => port.providerId === 'importyeti')?.execute).toHaveBeenCalledTimes(1)
    expect(providers.find(({ port }) => port.providerId === 'outscraper')?.execute).toHaveBeenCalledTimes(1)
    expect(providers.find(({ port }) => port.providerId === 'apollo_organizations')?.execute).toHaveBeenCalledTimes(1)
    expect(providers.find(({ port }) => port.providerId === 'importyeti')?.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        requestedAt: STARTED_AT,
        request: { product_description: 'cleaning supplies commercial', page_size: 25, offset: 0 },
      }),
    )
    expect(providers.find(({ port }) => port.providerId === 'outscraper')?.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        requestedAt: STARTED_AT,
        request: { query: 'cleaning supplies distributor commercial', region: 'Arkansas, US', limit: 25 },
      }),
    )
    expect(providers.find(({ port }) => port.providerId === 'apollo_organizations')?.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        requestedAt: STARTED_AT,
        request: {
          q_organization_keyword_tags: ['cleaning supplies', 'distributor', 'commercial'],
          organization_locations: ['Arkansas, US'],
          page: 1,
          per_page: 25,
        },
      }),
    )
  })

  it('preflights V2 Outscraper scope before any V2 provider can execute', async () => {
    const providers = providerPorts()
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: providers.map(({ port }) => port) })

    await expect(orchestrator.run({
      ...shadowEnvelope(),
      discoveryRequestId: 'invalid-outscraper-scope',
      intentV2: cleaningIntent,
      providerPackagesV2: compileBuyerCohortProviderPlan(cleaningIntent, DEFAULT_BUYER_COHORT_PROVIDER_BUDGET),
    })).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    expect(providers.every(({ execute }) => execute.mock.calls.length === 0)).toBe(true)
  })

  it.each([
    ['a malformed fingerprint', (packages: ProviderQueryPackageV2[]) => {
      packages[0] = { ...packages[0]!, requestFingerprint: '0'.repeat(64) }
    }],
    ['a duplicate fingerprint', (packages: ProviderQueryPackageV2[]) => {
      packages[1] = { ...packages[1]!, requestFingerprint: packages[0]!.requestFingerprint }
    }],
    ['an unsupported people package', (packages: ProviderQueryPackageV2[]) => {
      packages[0] = fingerprinted({
        ...packages[0]!, providerId: 'apollo_people', sourceMode: 'people_enrichment',
      })
    }],
    ['a package over the provider call budget', (packages: ProviderQueryPackageV2[]) => {
      packages[0] = fingerprinted({ ...packages[0]!, estimatedCalls: 4 })
    }],
    ['a package whose archetype mismatches its target variant', (packages: ProviderQueryPackageV2[]) => {
      packages[0] = fingerprinted({ ...packages[0]!, buyerArchetypes: ['small_end_buyer'] })
    }],
  ])('fails before provider work for %s', async (_case, mutate) => {
    const providers = providerPorts()
    const packages = [...compileBuyerCohortProviderPlan(
      cleaningIntent,
      DEFAULT_BUYER_COHORT_PROVIDER_BUDGET,
    )]
    mutate(packages)
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: providers.map(({ port }) => port) })

    await expect(orchestrator.run({
      ...shadowEnvelope(),
      intentV2: cleaningIntent,
      providerPackagesV2: packages,
    })).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    expect(providers.every(({ execute }) => execute.mock.calls.length === 0)).toBe(true)
  })

  it('normalizes an intent with variants outside its narrowed cohort to a safe request failure', async () => {
    const providers = providerPorts()
    const packages = compileBuyerCohortProviderPlan(cleaningIntent, DEFAULT_BUYER_COHORT_PROVIDER_BUDGET)
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({ providers: providers.map(({ port }) => port) })

    await expect(orchestrator.run({
      ...shadowEnvelope(),
      intentV2: {
        ...cleaningIntent,
        buyerCohort: { ...cleaningIntent.buyerCohort, targetArchetypes: ['distributor'] },
      },
      providerPackagesV2: packages,
    })).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    expect(providers.every(({ execute }) => execute.mock.calls.length === 0)).toBe(true)
  })

  it('keeps the legacy request bytes, immediate start, and response shape unchanged when V2 fields are absent', async () => {
    const execute = vi.fn(async () => ({ state: 'PENDING' as const, tenantId: 'tenant-a' }))
    const orchestrator = new BuyerDiscoveryShadowOrchestrator({
      providers: [{ providerId: 'outscraper', execute }],
    })
    const request = {
      ...shadowEnvelope(),
      providerRequests: [{
        providerId: 'outscraper' as const,
        providerRequestId: 'legacy-request-1',
        requestFingerprint: 'a'.repeat(64),
        requestedAt: STARTED_AT,
        sourceConfidence: 0.8,
        request: { query: 'legacy provider request' },
      }],
    }

    const resultPromise = orchestrator.run(request)

    expect(execute).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      providerRequestId: 'legacy-request-1',
      requestFingerprint: 'a'.repeat(64),
      requestedAt: STARTED_AT,
      request: { query: 'legacy provider request' },
    })
    await expect(resultPromise).resolves.toEqual({
      state: 'PARTIAL',
      tenantId: 'tenant-a',
      providerOutcomes: [{ providerId: 'outscraper', providerRequestId: 'legacy-request-1', state: 'PENDING' }],
      pendingProviderRequests: [{ providerId: 'outscraper', providerRequestId: 'legacy-request-1' }],
    })
  })
})

function yieldStats(overrides: Partial<ProviderVariantYieldStats>): ProviderVariantYieldStats {
  return {
    providerId: 'outscraper',
    variantKey: 'v1',
    state: 'completed',
    rawCandidates: 0,
    uniqueCompanies: 0,
    rejectedCandidates: 0,
    enrichedCompanies: 0,
    highIntentCandidates: 0,
    callsUsed: 1,
    creditsUsed: 1,
    ...overrides,
  }
}

function providerPorts(): Array<{
  port: BuyerDiscoveryProviderPort
  execute: ReturnType<typeof vi.fn>
}> {
  return (['importyeti', 'outscraper', 'apollo_organizations'] as const).map((providerId) => {
    const execute = vi.fn(async () => ({ state: 'PENDING' as const, tenantId: 'tenant-a' }))
    return { port: { providerId, execute }, execute }
  })
}

function shadowEnvelope() {
  return {
    tenantId: 'tenant-a',
    startedAt: STARTED_AT,
    completedAt: COMPLETED_AT,
    productProfile: { version: 'product-profile/v1', fingerprint: 'a'.repeat(64) },
    searchStrategy: { version: 'buyer-search/v2', fingerprint: 'b'.repeat(64) },
  }
}

function fingerprinted(
  item: Omit<ProviderQueryPackageV2, 'requestFingerprint'> & { requestFingerprint?: string },
): ProviderQueryPackageV2 {
  const withoutFingerprint = { ...item }
  delete withoutFingerprint.requestFingerprint
  return {
    ...withoutFingerprint,
    requestFingerprint: fingerprintProviderQueryPackage(withoutFingerprint),
  } as ProviderQueryPackageV2
}

function intentFixture(input: {
  offerKind: SearchIntentV2['offerProfile']['kind']
  tradeEvidenceRelevant: boolean
}): SearchIntentV2 {
  const archetypes = [
    'distributor',
    'importer',
    'wholesaler',
    'brand',
    'private_label_brand',
    'bulk_end_buyer',
    'retailer_central_buying',
  ] as const
  return {
    version: 'v2',
    rawQuery: input.offerKind === 'software' ? 'accounting software buyers' : 'cleaning supplies buyers in Arkansas',
    offerProfile: {
      kind: input.offerKind,
      canonicalOffer: input.offerKind === 'software' ? 'accounting software' : 'cleaning supplies',
      constraints: ['commercial'],
    },
    buyerCohort: {
      targetArchetypes: [...archetypes],
      excludedArchetypes: ['small_end_buyer', 'competitor', 'logistics_intermediary'],
      targetRoles: ['Purchasing / Procurement'],
      minimumPurchaseCapacity: 'meaningful',
      tradeEvidenceRelevant: input.tradeEvidenceRelevant,
    },
    location: { country: 'US', region: 'Arkansas' },
    variants: archetypes.map((buyerArchetype, index) => ({
      key: `v${index + 1}`,
      productTerm: index === 0
        ? input.offerKind === 'software' ? 'accounting software' : 'cleaning supplies'
        : `${input.offerKind === 'software' ? 'accounting software' : 'cleaning supplies'} ${[
          'bulk', 'industrial', 'wholesale', 'janitorial', 'commercial', 'institutional',
        ][index - 1]}`,
      buyerArchetype,
      qualifier: 'commercial',
    })),
  }
}

const cleaningIntent = intentFixture({ offerKind: 'physical_product', tradeEvidenceRelevant: true })
const softwareIntent = intentFixture({ offerKind: 'software', tradeEvidenceRelevant: false })
