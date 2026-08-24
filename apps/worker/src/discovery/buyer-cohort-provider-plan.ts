import { createHash } from 'node:crypto'

import {
  searchIntentV2Schema,
  type ProviderQueryPackageV2,
  type SearchIntentV2,
} from '@aivoya/contracts'

export type BuyerCohortDiscoveryProviderId = Exclude<ProviderQueryPackageV2['providerId'], 'apollo_people'>

export interface BuyerCohortProviderLimit {
  readonly maxCalls: number
  readonly maxCredits: number
  readonly estimatedCreditsPerCall: number
}

export interface BuyerCohortProviderBudget {
  readonly minimumUniqueCandidates: number
  readonly minimumHighIntentCandidates: number
  readonly providers: Readonly<Record<BuyerCohortDiscoveryProviderId, BuyerCohortProviderLimit>>
}

export const DEFAULT_BUYER_COHORT_PROVIDER_BUDGET: BuyerCohortProviderBudget = Object.freeze({
  // The first V1 page gives the user a prompt answer. V2 should keep using
  // distinct query variants until it has a meaningful pool to rank, rather
  // than stopping after a single provider wave happens to clear 40 records.
  minimumUniqueCandidates: 100,
  minimumHighIntentCandidates: 12,
  providers: Object.freeze({
    importyeti: Object.freeze({ maxCalls: 3, maxCredits: 3, estimatedCreditsPerCall: 1 }),
    outscraper: Object.freeze({ maxCalls: 4, maxCredits: 4, estimatedCreditsPerCall: 1 }),
    apollo_organizations: Object.freeze({ maxCalls: 2, maxCredits: 2, estimatedCreditsPerCall: 1 }),
  }),
})

export interface ProviderVariantYieldStats {
  readonly providerId: BuyerCohortDiscoveryProviderId
  readonly variantKey: string
  readonly state: 'completed' | 'pending' | 'failed'
  readonly rawCandidates: number
  readonly uniqueCompanies: number
  readonly rejectedCandidates: number
  readonly enrichedCompanies: number
  readonly highIntentCandidates: number
  readonly callsUsed: number
  readonly creditsUsed: number
}

export interface ProviderAggregateYieldStats {
  readonly uniqueCompanies: number
  readonly highIntentCandidates: number
}

const PROVIDER_HARD_CAPS: Readonly<Record<BuyerCohortDiscoveryProviderId, number>> = {
  importyeti: 3,
  outscraper: 4,
  apollo_organizations: 2,
}

const SOURCE_MODES: Readonly<Record<
  BuyerCohortDiscoveryProviderId,
  ProviderQueryPackageV2['sourceMode']
>> = {
  importyeti: 'trade_discovery',
  outscraper: 'business_discovery',
  apollo_organizations: 'organization_discovery',
}

const ARCHETYPE_TERMS: Readonly<Record<SearchIntentV2['variants'][number]['buyerArchetype'], string>> = {
  distributor: 'distributor',
  importer: 'importer',
  wholesaler: 'wholesaler',
  brand: 'brand',
  private_label_brand: 'private label brand',
  retailer_central_buying: 'retail central buying',
  oem: 'OEM',
  bulk_end_buyer: 'bulk buyer',
  small_end_buyer: 'small buyer',
  service_provider: 'service provider',
  competitor: 'competitor',
  logistics_intermediary: 'logistics intermediary',
  unknown: 'unknown buyer',
}

export function compileBuyerCohortProviderPlan(
  untrustedIntent: SearchIntentV2,
  budget: BuyerCohortProviderBudget,
): ProviderQueryPackageV2[] {
  const parsed = searchIntentV2Schema.safeParse(untrustedIntent)
  if (!parsed.success) fail()
  const intent = parsed.data
  const targetArchetypes = new Set(intent.buyerCohort.targetArchetypes)
  if (intent.variants.some(({ buyerArchetype }) => !targetArchetypes.has(buyerArchetype))) fail()
  assertBudget(budget)

  const packages: ProviderQueryPackageV2[] = []
  if (intent.offerProfile.kind === 'physical_product' && intent.buyerCohort.tradeEvidenceRelevant === true) {
    packages.push(...compileProvider(intent, budget, 'importyeti'))
  }
  packages.push(...compileProvider(intent, budget, 'outscraper'))
  packages.push(...compileProvider(intent, budget, 'apollo_organizations'))
  return packages
}

export function fingerprintProviderQueryPackage(
  queryPackage: ProviderQueryPackageV2 | Omit<ProviderQueryPackageV2, 'requestFingerprint'>,
): string {
  const fields: Partial<ProviderQueryPackageV2> = { ...queryPackage }
  delete fields.requestFingerprint
  return createHash('sha256').update(canonicalJson({
    fingerprintVersion: 'buyer-cohort-provider-package/v2',
    ...fields,
  })).digest('hex')
}

export function decideVariantExpansion(
  untrustedStats: ProviderVariantYieldStats | readonly ProviderVariantYieldStats[],
  budget: BuyerCohortProviderBudget,
  aggregate?: ProviderAggregateYieldStats,
): 'expand' | 'stop' {
  assertBudget(budget)
  const stats: readonly ProviderVariantYieldStats[] = Array.isArray(untrustedStats)
    ? untrustedStats
    : [untrustedStats as ProviderVariantYieldStats]
  if (stats.length === 0 || stats.some((item) => !validStats(item))) return 'stop'
  if (stats.some(({ state }) => state !== 'completed')) return 'stop'
  if (aggregate && (!Number.isSafeInteger(aggregate.uniqueCompanies) || aggregate.uniqueCompanies < 0
    || !Number.isSafeInteger(aggregate.highIntentCandidates) || aggregate.highIntentCandidates < 0)) return 'stop'

  for (const providerId of Object.keys(budget.providers) as BuyerCohortDiscoveryProviderId[]) {
    const providerStats = stats.filter((item) => item.providerId === providerId)
    const callsUsed = providerStats.reduce((total, item) => total + item.callsUsed, 0)
    const creditsUsed = providerStats.reduce((total, item) => total + item.creditsUsed, 0)
    if (callsUsed >= budget.providers[providerId].maxCalls
      || creditsUsed >= budget.providers[providerId].maxCredits) return 'stop'
  }

  const uniqueCompanies = aggregate?.uniqueCompanies
    ?? stats.reduce((total, item) => total + item.uniqueCompanies, 0)
  const highIntentCandidates = aggregate?.highIntentCandidates
    ?? stats.reduce((total, item) => total + item.highIntentCandidates, 0)
  return uniqueCompanies < budget.minimumUniqueCandidates
    && highIntentCandidates < budget.minimumHighIntentCandidates
    ? 'expand'
    : 'stop'
}

function compileProvider(
  intent: SearchIntentV2,
  budget: BuyerCohortProviderBudget,
  providerId: BuyerCohortDiscoveryProviderId,
): ProviderQueryPackageV2[] {
  const providerBudget = budget.providers[providerId]
  const creditBound = providerBudget.estimatedCreditsPerCall === 0
    ? providerBudget.maxCalls
    : Math.floor(providerBudget.maxCredits / providerBudget.estimatedCreditsPerCall)
  const packageCount = Math.min(
    intent.variants.length,
    PROVIDER_HARD_CAPS[providerId],
    providerBudget.maxCalls,
    creditBound,
  )
  if (packageCount === 0) return []
  const packages: ProviderQueryPackageV2[] = []
  const projections = new Set<string>()
  for (const variant of intent.variants) {
    const fields: Omit<ProviderQueryPackageV2, 'requestFingerprint'> = {
      providerId,
      sourceMode: SOURCE_MODES[providerId],
      variantKey: variant.key,
      terms: providerTerms(providerId, variant),
      buyerArchetypes: [variant.buyerArchetype],
      excludedTerms: intent.buyerCohort.excludedArchetypes.map((item) => ARCHETYPE_TERMS[item]),
      ...(intent.location ? { location: { ...intent.location } } : {}),
      estimatedCalls: 1,
      estimatedCredits: providerBudget.estimatedCreditsPerCall,
    }
    const projection = canonicalJson({
      providerId,
      request: projectProviderPackageRequest(fields),
    })
    if (projections.has(projection)) continue
    projections.add(projection)
    packages.push({ ...fields, requestFingerprint: fingerprintProviderQueryPackage(fields) })
    if (packages.length === packageCount) break
  }
  return packages
}

export function projectProviderPackageRequest(
  queryPackage: Pick<ProviderQueryPackageV2, 'providerId' | 'terms' | 'location'>,
): Record<string, unknown> {
  if (queryPackage.providerId === 'importyeti') {
    return {
      product_description: queryPackage.terms.join(' '),
      page_size: 25,
      offset: 0,
    }
  }
  if (queryPackage.providerId === 'outscraper') {
    const region = queryPackage.location ? locationLabel(queryPackage.location) : undefined
    return {
      query: queryPackage.terms.join(' '),
      ...(region ? { region } : {}),
      limit: 25,
    }
  }
  if (queryPackage.providerId === 'apollo_organizations') {
    const region = queryPackage.location ? locationLabel(queryPackage.location) : undefined
    return {
      q_organization_keyword_tags: [...queryPackage.terms],
      ...(region ? { organization_locations: [region] } : {}),
      page: 1,
      per_page: 25,
    }
  }
  fail()
}

function providerTerms(
  providerId: BuyerCohortDiscoveryProviderId,
  variant: SearchIntentV2['variants'][number],
): string[] {
  const terms = providerId === 'importyeti'
    ? [variant.productTerm, variant.qualifier]
    : [variant.productTerm, ARCHETYPE_TERMS[variant.buyerArchetype], variant.qualifier]
  return uniqueTerms(terms)
}

function uniqueTerms(terms: readonly (string | undefined)[]): string[] {
  const seen = new Set<string>()
  return terms.flatMap((term) => {
    if (!term) return []
    const key = normalizeText(term)
    if (!key || seen.has(key)) return []
    seen.add(key)
    return [term.trim()]
  })
}

function assertBudget(budget: BuyerCohortProviderBudget): void {
  if (!Number.isSafeInteger(budget.minimumUniqueCandidates) || budget.minimumUniqueCandidates <= 0
    || !Number.isSafeInteger(budget.minimumHighIntentCandidates) || budget.minimumHighIntentCandidates <= 0) fail()
  for (const providerId of Object.keys(PROVIDER_HARD_CAPS) as BuyerCohortDiscoveryProviderId[]) {
    const limit = budget.providers[providerId]
    if (!limit
      || !Number.isSafeInteger(limit.maxCalls) || limit.maxCalls < 0 || limit.maxCalls > PROVIDER_HARD_CAPS[providerId]
      || !Number.isSafeInteger(limit.maxCredits) || limit.maxCredits < 0
      || !Number.isSafeInteger(limit.estimatedCreditsPerCall) || limit.estimatedCreditsPerCall < 0) fail()
  }
}

function validStats(stats: ProviderVariantYieldStats): boolean {
  return typeof stats.variantKey === 'string' && stats.variantKey.trim().length > 0
    && Object.hasOwn(PROVIDER_HARD_CAPS, stats.providerId)
    && ['completed', 'pending', 'failed'].includes(stats.state)
    && [
      stats.rawCandidates,
      stats.uniqueCompanies,
      stats.rejectedCandidates,
      stats.enrichedCompanies,
      stats.highIntentCandidates,
      stats.callsUsed,
      stats.creditsUsed,
    ].every((value) => Number.isSafeInteger(value) && value >= 0)
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/gu, ' ').trim()
}

function locationLabel(location: NonNullable<ProviderQueryPackageV2['location']>): string {
  return [location.city, location.region, location.country].filter((item): item is string => Boolean(item)).join(', ')
}

function fail(): never {
  throw new TypeError('INVALID_BUYER_COHORT_PROVIDER_PLAN')
}
