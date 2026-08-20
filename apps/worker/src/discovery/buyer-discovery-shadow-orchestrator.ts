import {
  buildTradeRelationshipTimeline,
  createDiscoveryRunDefinition,
  createCanonicalCandidateCompany,
  createRawDiscoveryEvidence,
  finalizeImportYetiCandidateCompanies,
  finalizeOutscraperCanonicalCandidates,
  prepareImportYetiCandidateCompanies,
  prepareOutscraperCanonicalCandidates,
  tradePartyKey,
  type DiscoveryRunDefinitionDraft,
  type PreparedImportYetiCandidateCompanies,
  type PreparedOutscraperCanonicalCandidates,
} from '@aivoya/buyer-qualification'
import type {
  CanonicalCandidateCompany,
  CanonicalTradeShipmentEvidence,
  DiscoveryRunDefinition,
  RawDiscoveryEvidence,
  RawTradeEvidence,
  TradeRelationshipTimeline,
} from '@aivoya/contracts'

import type { LiveDiscoveryProviderErrorCode } from './live-discovery-provider-error.js'

export type BuyerDiscoveryProviderId = 'importyeti' | 'outscraper' | 'apollo_organizations'

export interface BuyerDiscoveryProviderRequest {
  providerId: BuyerDiscoveryProviderId
  providerRequestId: string
  requestFingerprint: string
  requestedAt: string
  sourceConfidence: number
  request: unknown
  sourceUri?: string
  license?: string
}

export interface BuyerDiscoveryShadowRequest {
  tenantId: string
  discoveryRequestId?: string
  startedAt: string
  completedAt: string
  productProfile: { version: string; fingerprint: string }
  searchStrategy: { version: string; fingerprint: string }
  providerRequests: readonly BuyerDiscoveryProviderRequest[]
  tradeTimeline?: { additionWindowDays: number; inactivityThresholdDays: number }
  signal?: AbortSignal
}

export type BuyerDiscoveryProviderResult =
  | {
    state: 'COMPLETED'
    tenantId: string
    payload: unknown
    retrievedAt: string
    sourceUri?: string
    license?: string
  }
  | { state: 'PENDING'; tenantId: string }

export interface BuyerDiscoveryProviderPort {
  providerId: BuyerDiscoveryProviderId
  executionMode?: 'SYNCHRONOUS' | 'POLLABLE'
  execute(input: {
    tenantId: string
    discoveryRequestId?: string
    providerRequestId: string
    requestFingerprint: string
    requestedAt: string
    request: unknown
    signal?: AbortSignal
  }): Promise<BuyerDiscoveryProviderResult>
}

export type ProviderAttemptOutcome =
  | { providerId: BuyerDiscoveryProviderId; providerRequestId: string; state: 'COMPLETED' }
  | { providerId: BuyerDiscoveryProviderId; providerRequestId: string; state: 'PENDING' }
  | { providerId: BuyerDiscoveryProviderId; providerRequestId: string; state: 'FAILED'; code: BuyerDiscoveryShadowErrorCode; retryable: boolean; providerErrorCode?: LiveDiscoveryProviderErrorCode }

export interface DiscoveryShadowPersistenceInput {
  tenantId: string
  evidence: readonly RawDiscoveryEvidence[]
  run: DiscoveryRunDefinition
  candidates: readonly CanonicalCandidateCompany[]
}

export interface DiscoveryShadowPersistenceResult {
  replayed: boolean
  runId: string
  candidateIds: readonly string[]
}

export interface DiscoveryShadowPersistencePort {
  persist(input: DiscoveryShadowPersistenceInput): Promise<DiscoveryShadowPersistenceResult>
}

export interface BuyerDiscoveryProviderWarning {
  providerId: BuyerDiscoveryProviderId
  providerRequestId: string
  code: string
  providerRecordId: string
  missingFields: string[]
}

export interface BuyerDiscoveryTradeWarning {
  providerId: 'importyeti'
  providerRequestId: string
  code: string
  providerRecordId: string
  missingFields: string[]
}

export interface BuyerDiscoveryTradeNormalizationInput {
  tenantId: string
  payload: unknown
  retrievedAt: string
  sourceConfidence: number
  sourceUri?: string
  license?: string
}

export interface BuyerDiscoveryTradeNormalizationResult {
  rawEvidence: RawTradeEvidence[]
  shipments: CanonicalTradeShipmentEvidence[]
  warnings: Array<{
    code: string
    providerRecordId: string
    missingFields: string[]
  }>
}

export interface BuyerDiscoveryTradeNormalizationPort {
  providerId: 'importyeti'
  normalize(input: BuyerDiscoveryTradeNormalizationInput): BuyerDiscoveryTradeNormalizationResult
}

export type BuyerDiscoveryTradeReport =
  | { status: 'NOT_REQUESTED' }
  | {
    status: 'NORMALIZED_NON_DURABLE'
    rawEvidence: RawTradeEvidence[]
    shipments: CanonicalTradeShipmentEvidence[]
    buyerTimelines: TradeRelationshipTimeline[]
    purchaseTimingSignals: []
    warnings: BuyerDiscoveryTradeWarning[]
    evidenceGaps: Array<{
      code: 'NO_IMPORTYETI_RESULT' | 'NO_TRADE_NORMALIZER' | 'NO_CANONICAL_SHIPMENTS' | 'PRODUCT_RELEVANCE_UNVERIFIED'
      reason: string
      buyerKey?: string
    }>
  }

export type BuyerDiscoveryShadowResult =
  | {
    state: 'PARTIAL'
    tenantId: string
    providerOutcomes: ProviderAttemptOutcome[]
    pendingProviderRequests: Array<{ providerId: BuyerDiscoveryProviderId; providerRequestId: string }>
  }
  | {
    state: 'COMPLETED'
    tenantId: string
    providerOutcomes: ProviderAttemptOutcome[]
    evaluatedAt: string
    discoveryRun: DiscoveryRunDefinition
    rawEvidence: RawDiscoveryEvidence[]
    candidates: CanonicalCandidateCompany[]
    providerWarnings: BuyerDiscoveryProviderWarning[]
    trade: BuyerDiscoveryTradeReport
    persistence:
      | { status: 'NOT_REQUESTED' }
      | ({ status: 'PERSISTED' } & DiscoveryShadowPersistenceResult)
  }

export type BuyerDiscoveryShadowErrorCode =
  | 'INVALID_REQUEST'
  | 'UNSUPPORTED_PROVIDER'
  | 'PROVIDER_EXECUTION_FAILED'
  | 'PROVIDER_NORMALIZATION_FAILED'
  | 'PROVIDER_SCOPE_MISMATCH'
  | 'PROVIDER_EVIDENCE_OUTSIDE_RUN_WINDOW'
  | 'CANCELLED'

export class BuyerDiscoveryShadowError extends Error {
  readonly code: BuyerDiscoveryShadowErrorCode
  readonly providerId: BuyerDiscoveryProviderId | undefined
  readonly providerRequestId: string | undefined
  readonly retryable: boolean
  readonly providerErrorCode: string | undefined

  constructor(
    code: BuyerDiscoveryShadowErrorCode,
    providerId?: BuyerDiscoveryProviderId,
    providerRequestId?: string,
    options: Readonly<{ retryable?: boolean; providerErrorCode?: string }> = {},
  ) {
    super(code)
    this.name = 'BuyerDiscoveryShadowError'
    this.code = code
    this.providerId = providerId
    this.providerRequestId = providerRequestId
    this.retryable = options.retryable ?? false
    this.providerErrorCode = options.providerErrorCode
  }
}

type ProviderExecution = {
  request: BuyerDiscoveryProviderRequest
  result: BuyerDiscoveryProviderResult
}

type ProviderCompletion = {
  request: BuyerDiscoveryProviderRequest
  result: Extract<BuyerDiscoveryProviderResult, { state: 'COMPLETED' }>
}

type PreparedProvider =
  | {
    providerId: 'importyeti'
    providerRequestId: string
    prepared: PreparedImportYetiCandidateCompanies
    orchestrationWarnings: BuyerDiscoveryProviderWarning[]
  }
  | {
    providerId: 'apollo_organizations'
    providerRequestId: string
    prepared: PreparedApolloOrganizations
    orchestrationWarnings: BuyerDiscoveryProviderWarning[]
  }
  | {
    providerId: 'outscraper'
    providerRequestId: string
    prepared: PreparedOutscraperCanonicalCandidates
    orchestrationWarnings: BuyerDiscoveryProviderWarning[]
  }

type PreparedApolloOrganizations = {
  rawEvidence: RawDiscoveryEvidence[]
  candidateDrafts: PreparedOutscraperCanonicalCandidates['candidateDrafts']
  warnings: Array<{ code: string; providerRecordId: string; missingFields: string[] }>
}

export class BuyerDiscoveryShadowOrchestrator {
  private readonly providers = new Map<BuyerDiscoveryProviderId, BuyerDiscoveryProviderPort>()
  private readonly persistence: DiscoveryShadowPersistencePort | undefined
  private readonly tradeNormalizer: BuyerDiscoveryTradeNormalizationPort | undefined

  constructor(input: {
    providers: readonly BuyerDiscoveryProviderPort[]
    persistence?: DiscoveryShadowPersistencePort
    tradeNormalizer?: BuyerDiscoveryTradeNormalizationPort
  }) {
    for (const provider of input.providers) {
      if (this.providers.has(provider.providerId)) {
        throw new BuyerDiscoveryShadowError('INVALID_REQUEST', provider.providerId)
      }
      this.providers.set(provider.providerId, provider)
    }
    this.persistence = input.persistence
    this.tradeNormalizer = input.tradeNormalizer
  }

  async run(input: BuyerDiscoveryShadowRequest): Promise<BuyerDiscoveryShadowResult> {
    const request = normalizeRequest(input, this.providers)
    assertNotCancelled(input.signal)

    const settled = await Promise.allSettled(request.providerRequests.map((providerRequest) =>
      executeProviderRequest(request, providerRequest, this.providers, input.signal)))
    assertNotCancelled(input.signal)
    const providerOutcomes = settled.map((item, index) => toProviderAttemptOutcome(request.providerRequests[index]!, item))
      .sort(compareProviderIdentity)
    const providerResults = settled.flatMap((item) => item.status === 'fulfilled' ? [item.value] : [])
      .sort((left, right) => compareProviderIdentity(left.request, right.request))
    const pendingProviderRequests = pendingProviderIdentities(providerResults)
    if (providerOutcomes.some((item) => item.state !== 'COMPLETED')) {
      return { state: 'PARTIAL', tenantId: request.tenantId, providerOutcomes, pendingProviderRequests }
    }
    const completions = providerResults as ProviderCompletion[]
    const preparedProviders = completions.map((completion) => {
      try {
        return prepareProvider(request, completion)
      } catch (error) {
        throw providerNormalizationError(completion, error)
      }
    })

    const rawEvidence = distinctById(preparedProviders.flatMap(({ prepared }) => prepared.rawEvidence))
    const providerWarnings = providerWarningReport(preparedProviders)
    const trade = buildTradeReport(request, completions, this.tradeNormalizer)
    const discoveryRun = createDiscoveryRunDefinition({
      draft: discoveryRunDraft(request, preparedProviders, providerWarnings),
      evidence: rawEvidence,
    })
    const candidates = distinctById(preparedProviders.flatMap((item) => {
      try {
        return finalizeProvider(discoveryRun, item)
      } catch (error) {
        const completion = completions.find(({ request: providerRequest }) =>
          providerRequest.providerId === item.providerId && providerRequest.providerRequestId === item.providerRequestId)
        if (!completion) throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
        throw providerNormalizationError(completion, error)
      }
    }))

    assertNotCancelled(input.signal)
    const persisted = this.persistence
      ? await this.persistence.persist({
        tenantId: request.tenantId,
        evidence: rawEvidence,
        run: discoveryRun,
        candidates,
      })
      : undefined

    return {
      state: 'COMPLETED',
      tenantId: request.tenantId,
      providerOutcomes,
      evaluatedAt: request.completedAt,
      discoveryRun,
      rawEvidence,
      candidates,
      providerWarnings,
      trade,
      persistence: persisted ? { status: 'PERSISTED', ...persisted } : { status: 'NOT_REQUESTED' },
    }
  }
}

function buildTradeReport(
  request: NormalizedRequest,
  completions: readonly ProviderCompletion[],
  tradeNormalizer: BuyerDiscoveryTradeNormalizationPort | undefined,
): BuyerDiscoveryTradeReport {
  if (!request.tradeTimeline) return { status: 'NOT_REQUESTED' }
  const importYetiCompletions = completions.filter(({ request: item }) => item.providerId === 'importyeti')
  if (importYetiCompletions.length === 0) {
    return {
      status: 'NORMALIZED_NON_DURABLE',
      rawEvidence: [],
      shipments: [],
      buyerTimelines: [],
      purchaseTimingSignals: [],
      warnings: [],
      evidenceGaps: [{
        code: 'NO_IMPORTYETI_RESULT',
        reason: 'No completed ImportYeti response was available for trade normalization.',
      }],
    }
  }
  if (!tradeNormalizer) {
    return {
      status: 'NORMALIZED_NON_DURABLE',
      rawEvidence: [],
      shipments: [],
      buyerTimelines: [],
      purchaseTimingSignals: [],
      warnings: [],
      evidenceGaps: [{
        code: 'NO_TRADE_NORMALIZER',
        reason: 'Trade normalization was requested, but no explicit ImportYeti trade-normalization port was provided.',
      }],
    }
  }

  const normalized = importYetiCompletions.map((completion) => {
    try {
      return {
        providerRequestId: completion.request.providerRequestId,
        result: tradeNormalizer.normalize({
          tenantId: request.tenantId,
          payload: completion.result.payload,
          retrievedAt: completion.result.retrievedAt,
          sourceConfidence: completion.request.sourceConfidence,
          ...(completion.result.sourceUri ?? completion.request.sourceUri
            ? { sourceUri: completion.result.sourceUri ?? completion.request.sourceUri }
            : {}),
          ...(completion.result.license ?? completion.request.license
            ? { license: completion.result.license ?? completion.request.license }
            : {}),
        }),
      }
    } catch (error) {
      throw providerNormalizationError(completion, error)
    }
  })
  for (const { result } of normalized) {
    if (result.rawEvidence.some((item) => item.tenantId !== request.tenantId)
      || result.shipments.some((item) => item.tenantId !== request.tenantId)) {
      throw new BuyerDiscoveryShadowError('PROVIDER_SCOPE_MISMATCH', 'importyeti')
    }
  }
  const rawEvidence = distinctById(normalized.flatMap(({ result }) => result.rawEvidence))
  const shipments = distinctById(normalized.flatMap(({ result }) => result.shipments))
  const warnings = normalized.flatMap(({ providerRequestId, result }) => result.warnings.map((warning) => ({
    providerId: 'importyeti' as const,
    providerRequestId,
    ...warning,
  }))).sort(compareTradeWarnings)

  const byBuyer = new Map<string, CanonicalTradeShipmentEvidence[]>()
  for (const shipment of shipments) {
    const buyerKey = tradePartyKey(shipment.buyer)
    const buyerShipments = byBuyer.get(buyerKey)
    if (buyerShipments) buyerShipments.push(shipment)
    else byBuyer.set(buyerKey, [shipment])
  }
  const buyerTimelines = [...byBuyer.entries()].map(([buyerKey, buyerShipments]) =>
    buildTradeRelationshipTimeline({
      tenantId: request.tenantId,
      buyerKey,
      evaluatedAt: request.completedAt,
      additionWindowDays: request.tradeTimeline!.additionWindowDays,
      inactivityThresholdDays: request.tradeTimeline!.inactivityThresholdDays,
      shipments: buyerShipments,
    }),
  ).sort((left, right) => compareCodeUnits(left.buyerKey, right.buyerKey))

  return {
    status: 'NORMALIZED_NON_DURABLE',
    rawEvidence,
    shipments,
    buyerTimelines,
    purchaseTimingSignals: [],
    warnings,
    evidenceGaps: buyerTimelines.length === 0
      ? [{
        code: 'NO_CANONICAL_SHIPMENTS',
        reason: 'The provider response contained no shipment row with the explicit fields required for canonical trade evidence.',
      }]
      : buyerTimelines.map(({ buyerKey }) => ({
        code: 'PRODUCT_RELEVANCE_UNVERIFIED' as const,
        buyerKey,
        reason: 'Raw shipment descriptions have not been deterministically matched to the seller product profile; purchase-timing signals remain unavailable.',
      })),
  }
}

function prepareProvider(
  request: NormalizedRequest,
  completion: ProviderCompletion,
): PreparedProvider {
  const common = {
    tenantId: request.tenantId,
    payload: completion.result.payload,
    retrievedAt: completion.result.retrievedAt,
    discoveredAt: request.completedAt,
    sourceConfidence: completion.request.sourceConfidence,
    ...(completion.result.sourceUri ?? completion.request.sourceUri
      ? { sourceUri: completion.result.sourceUri ?? completion.request.sourceUri }
      : {}),
    ...(completion.result.license ?? completion.request.license
      ? { license: completion.result.license ?? completion.request.license }
      : {}),
  }
  if (completion.request.providerId === 'importyeti') {
    return ensureProviderResponseEvidence(request, completion, {
      providerId: 'importyeti',
      providerRequestId: completion.request.providerRequestId,
      prepared: prepareImportYetiCandidateCompanies(common),
      orchestrationWarnings: [],
    })
  }
  if (completion.request.providerId === 'apollo_organizations') {
    return ensureProviderResponseEvidence(request, completion, {
      providerId: 'apollo_organizations', providerRequestId: completion.request.providerRequestId,
      prepared: prepareApolloOrganizations(common), orchestrationWarnings: [],
    })
  }
  return ensureProviderResponseEvidence(request, completion, {
    providerId: 'outscraper',
    providerRequestId: completion.request.providerRequestId,
    prepared: prepareOutscraperCanonicalCandidates(common),
    orchestrationWarnings: [],
  })
}

function ensureProviderResponseEvidence(
  request: NormalizedRequest,
  completion: ProviderCompletion,
  item: PreparedProvider,
): PreparedProvider {
  if (item.prepared.rawEvidence.length > 0) return item
  const providerRecordId = `response:${completion.request.providerRequestId}`
  const rawEvidence = createRawDiscoveryEvidence({
    tenantId: request.tenantId,
    providerId: item.providerId,
    providerRecordId,
    payload: jsonValue(completion.result.payload),
    retrievedAt: completion.result.retrievedAt,
    ...(completion.result.sourceUri ?? completion.request.sourceUri
      ? { sourceUri: completion.result.sourceUri ?? completion.request.sourceUri }
      : {}),
    ...(completion.result.license ?? completion.request.license
      ? { license: completion.result.license ?? completion.request.license }
      : {}),
    evidence: {
      tenantId: request.tenantId,
      referenceKind: 'canonical',
      sourceType: 'public_business',
      sourceId: item.providerId,
      claim: 'Provider completed with no candidate record rows',
      capturedAt: completion.result.retrievedAt,
      confidence: completion.request.sourceConfidence,
    },
  })
  const warning: BuyerDiscoveryProviderWarning = {
    providerId: item.providerId,
    providerRequestId: item.providerRequestId,
    code: 'EMPTY_PROVIDER_RESULT',
    providerRecordId,
    missingFields: ['candidateRows'],
  }
  if (item.providerId === 'importyeti') {
    return { ...item, prepared: { ...item.prepared, rawEvidence: [rawEvidence] }, orchestrationWarnings: [warning] }
  }
  if (item.providerId === 'apollo_organizations') {
    return { ...item, prepared: { ...item.prepared, rawEvidence: [rawEvidence] }, orchestrationWarnings: [warning] }
  }
  return { ...item, prepared: { ...item.prepared, rawEvidence: [rawEvidence] }, orchestrationWarnings: [warning] }
}

function finalizeProvider(
  discoveryRun: DiscoveryRunDefinition,
  item: PreparedProvider,
): CanonicalCandidateCompany[] {
  if (item.providerId === 'importyeti') return finalizeImportYetiCandidateCompanies({ discoveryRun, prepared: item.prepared })
  if (item.providerId === 'outscraper') return finalizeOutscraperCanonicalCandidates({ discoveryRun, prepared: item.prepared })
  return item.prepared.candidateDrafts.map((draft) => createCanonicalCandidateCompany({
    discoveryRun, evidence: item.prepared.rawEvidence,
    draft: { ...draft, discoveryRunId: discoveryRun.id, provenance: { ...draft.provenance, discoveryRunId: discoveryRun.id } },
  }))
}

function prepareApolloOrganizations(input: { tenantId: string; payload: unknown; retrievedAt: string; discoveredAt: string; sourceConfidence: number; sourceUri?: string; license?: string }): PreparedApolloOrganizations {
  const organizations = input.payload && typeof input.payload === 'object' && Array.isArray((input.payload as { organizations?: unknown }).organizations)
    ? (input.payload as { organizations: unknown[] }).organizations : []
  const rawEvidence: RawDiscoveryEvidence[] = []
  const candidateDrafts: PreparedApolloOrganizations['candidateDrafts'] = []
  const warnings: PreparedApolloOrganizations['warnings'] = []
  for (const item of organizations) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const id = typeof row.id === 'string' && row.id.trim() ? row.id : undefined
    const name = typeof row.name === 'string' && row.name.trim() ? row.name.trim() : undefined
    const recordId = id ?? `organization:${rawEvidence.length}`
    const raw = createRawDiscoveryEvidence({ tenantId: input.tenantId, providerId: 'apollo_organizations', providerRecordId: recordId, payload: jsonValue(row), retrievedAt: input.retrievedAt, ...(input.sourceUri ? { sourceUri: input.sourceUri } : {}), ...(input.license ? { license: input.license } : {}), evidence: { tenantId: input.tenantId, referenceKind: 'canonical', sourceType: 'public_business', sourceId: 'apollo_organizations', claim: 'Apollo organization search result', capturedAt: input.retrievedAt, confidence: input.sourceConfidence } })
    rawEvidence.push(raw)
    if (!id || !name) { warnings.push({ code: 'INSUFFICIENT_COMPANY_FACTS', providerRecordId: recordId, missingFields: [!id ? 'organizationId' : 'name'] }); continue }
    const reference = { tenantId: input.tenantId, rawEvidenceId: raw.id }
    const facts = [{ key: 'name', state: 'OBSERVED' as const, value: name, evidenceRefs: [reference], explanation: 'Apollo organization name' }]
    for (const [key, fact] of [['website_url', 'website'], ['primary_domain', 'domain'], ['city', 'city'], ['state', 'state'], ['country', 'country']] as const) if (typeof row[key] === 'string' && row[key].trim()) facts.push({ key: fact, state: 'OBSERVED' as const, value: row[key].trim(), evidenceRefs: [reference], explanation: 'Apollo organization field' })
    candidateDrafts.push({ tenantId: input.tenantId, discoveredAt: input.discoveredAt, providerIdentities: [{ tenantId: input.tenantId, providerId: 'apollo_organizations', providerListingId: id, state: 'OBSERVED', confidence: input.sourceConfidence, evidenceRefs: [reference], provenance: { evidenceRefs: [reference] } }], facts, conflicts: [], provenance: { tenantId: input.tenantId, evidenceRefs: [reference] }, warnings: [] })
  }
  return { rawEvidence, candidateDrafts, warnings }
}

function discoveryRunDraft(
  request: NormalizedRequest,
  preparedProviders: readonly PreparedProvider[],
  warnings: readonly BuyerDiscoveryProviderWarning[],
): DiscoveryRunDefinitionDraft {
  return {
    tenantId: request.tenantId,
    productQualificationProfileVersion: request.productProfile.version,
    productQualificationProfileFingerprint: request.productProfile.fingerprint,
    searchStrategyVersion: request.searchStrategy.version,
    searchStrategyFingerprint: request.searchStrategy.fingerprint,
    startedAt: request.startedAt,
    completedAt: request.completedAt,
    providerRequests: preparedProviders.map((item) => {
      const providerRequest = request.providerRequests.find((candidate) =>
        candidate.providerId === item.providerId && candidate.providerRequestId === item.providerRequestId)
      if (!providerRequest) throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
      return {
        tenantId: request.tenantId,
        providerId: item.providerId,
        providerRequestId: item.providerRequestId,
        requestFingerprint: providerRequest.requestFingerprint,
        requestedAt: providerRequest.requestedAt,
        rawEvidenceRefs: item.prepared.rawEvidence.map(({ id }) => ({ tenantId: request.tenantId, rawEvidenceId: id })),
      }
    }),
    warnings: warnings.map((warning) => [
      warning.providerId,
      warning.providerRequestId,
      warning.code,
      warning.providerRecordId,
      warning.missingFields.join(','),
    ].join(':')),
  }
}

function providerWarningReport(preparedProviders: readonly PreparedProvider[]): BuyerDiscoveryProviderWarning[] {
  return preparedProviders.flatMap((item) => [
    ...item.prepared.warnings.map((warning) => ({
      providerId: item.providerId,
      providerRequestId: item.providerRequestId,
      code: warning.code,
      providerRecordId: warning.providerRecordId,
      missingFields: [...warning.missingFields],
    })),
    ...item.orchestrationWarnings,
  ]).sort(compareProviderWarnings)
}

type NormalizedRequest = Omit<BuyerDiscoveryShadowRequest, 'signal'>

function normalizeRequest(
  input: BuyerDiscoveryShadowRequest,
  providers: ReadonlyMap<BuyerDiscoveryProviderId, BuyerDiscoveryProviderPort>,
): NormalizedRequest {
  const tenantId = input.tenantId.trim()
  if (!tenantId || !isTimestamp(input.startedAt) || !isTimestamp(input.completedAt)
    || Date.parse(input.completedAt) < Date.parse(input.startedAt)
    || !input.productProfile.version.trim() || !isFingerprint(input.productProfile.fingerprint)
    || !input.searchStrategy.version.trim() || !isFingerprint(input.searchStrategy.fingerprint)
    || input.providerRequests.length === 0 || input.providerRequests.length > 100
    || (input.tradeTimeline !== undefined && (
      !Number.isInteger(input.tradeTimeline.additionWindowDays) || input.tradeTimeline.additionWindowDays <= 0
      || !Number.isInteger(input.tradeTimeline.inactivityThresholdDays) || input.tradeTimeline.inactivityThresholdDays <= 0
    ))) {
    throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
  }

  const seen = new Set<string>()
  const providerRequests = input.providerRequests.map((request) => {
    const providerRequestId = request.providerRequestId.trim()
    const key = `${request.providerId}\u0000${providerRequestId}`
    if (!providerRequestId || seen.has(key) || !providers.has(request.providerId)
      || !isFingerprint(request.requestFingerprint) || !isTimestamp(request.requestedAt)
      || Date.parse(request.requestedAt) < Date.parse(input.startedAt)
      || Date.parse(request.requestedAt) > Date.parse(input.completedAt)
      || !Number.isFinite(request.sourceConfidence) || request.sourceConfidence < 0 || request.sourceConfidence > 1) {
      throw new BuyerDiscoveryShadowError(
        providers.has(request.providerId) ? 'INVALID_REQUEST' : 'UNSUPPORTED_PROVIDER',
        request.providerId,
        providerRequestId || undefined,
      )
    }
    seen.add(key)
    return { ...request, providerRequestId }
  }).sort(compareProviderIdentity)

  return {
    tenantId,
    ...(input.discoveryRequestId !== undefined ? { discoveryRequestId: input.discoveryRequestId } : {}),
    startedAt: input.startedAt,
    completedAt: input.completedAt,
    productProfile: { version: input.productProfile.version.trim(), fingerprint: input.productProfile.fingerprint },
    searchStrategy: { version: input.searchStrategy.version.trim(), fingerprint: input.searchStrategy.fingerprint },
    providerRequests,
    ...(input.tradeTimeline ? { tradeTimeline: { ...input.tradeTimeline } } : {}),
  }
}

function distinctById<T extends { id: string }>(items: readonly T[]): T[] {
  const byId = new Map<string, T>()
  for (const item of items) {
    const existing = byId.get(item.id)
    if (existing && JSON.stringify(existing) !== JSON.stringify(item)) {
      throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    }
    byId.set(item.id, item)
  }
  return [...byId.values()].sort((left, right) => compareCodeUnits(left.id, right.id))
}

function assertNotCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new BuyerDiscoveryShadowError('CANCELLED')
}

async function executeProviderRequest(
  request: NormalizedRequest,
  providerRequest: BuyerDiscoveryProviderRequest,
  providers: ReadonlyMap<BuyerDiscoveryProviderId, BuyerDiscoveryProviderPort>,
  signal: AbortSignal | undefined,
): Promise<ProviderExecution> {
  const provider = providers.get(providerRequest.providerId)
  if (!provider) {
    throw new BuyerDiscoveryShadowError(
      'UNSUPPORTED_PROVIDER', providerRequest.providerId, providerRequest.providerRequestId,
    )
  }

  assertNotCancelled(signal)
  let result: BuyerDiscoveryProviderResult
  try {
    result = await provider.execute({
      tenantId: request.tenantId,
      ...(request.discoveryRequestId !== undefined ? { discoveryRequestId: request.discoveryRequestId } : {}),
      providerRequestId: providerRequest.providerRequestId,
      requestFingerprint: providerRequest.requestFingerprint,
      requestedAt: providerRequest.requestedAt,
      request: providerRequest.request,
      ...(signal ? { signal } : {}),
    })
  } catch (caught) {
    if (signal?.aborted) throw new BuyerDiscoveryShadowError('CANCELLED')
    const providerError = sanitizedLiveProviderError(caught)
    throw new BuyerDiscoveryShadowError(
      'PROVIDER_EXECUTION_FAILED',
      providerRequest.providerId,
      providerRequest.providerRequestId,
      providerError
        ? { providerErrorCode: providerError.code, retryable: providerError.retryable }
        : {},
    )
  }

  assertNotCancelled(signal)
  try {
    if (result.tenantId.trim() !== request.tenantId) {
      throw new BuyerDiscoveryShadowError(
        'PROVIDER_SCOPE_MISMATCH', providerRequest.providerId, providerRequest.providerRequestId,
      )
    }
    if (result.state === 'COMPLETED' && (!isTimestamp(result.retrievedAt)
      || Date.parse(result.retrievedAt) < Date.parse(providerRequest.requestedAt)
      || Date.parse(result.retrievedAt) > Date.parse(request.completedAt))) {
      throw new BuyerDiscoveryShadowError(
        'PROVIDER_EVIDENCE_OUTSIDE_RUN_WINDOW', providerRequest.providerId, providerRequest.providerRequestId,
      )
    }
    return { request: providerRequest, result }
  } catch (caught) {
    if (caught instanceof BuyerDiscoveryShadowError) throw caught
    throw new BuyerDiscoveryShadowError(
      'PROVIDER_EXECUTION_FAILED', providerRequest.providerId, providerRequest.providerRequestId,
    )
  }
}

function toProviderAttemptOutcome(
  providerRequest: BuyerDiscoveryProviderRequest,
  settled: PromiseSettledResult<ProviderExecution>,
): ProviderAttemptOutcome {
  if (settled.status === 'fulfilled') {
    return {
      providerId: providerRequest.providerId,
      providerRequestId: providerRequest.providerRequestId,
      state: settled.value.result.state,
    }
  }
  const error = settled.reason
  if (error instanceof BuyerDiscoveryShadowError) {
    return {
      providerId: providerRequest.providerId,
      providerRequestId: providerRequest.providerRequestId,
      state: 'FAILED',
      code: error.code,
      retryable: error.retryable,
      ...(error.providerErrorCode ? { providerErrorCode: error.providerErrorCode as LiveDiscoveryProviderErrorCode } : {}),
    }
  }
  return {
    providerId: providerRequest.providerId,
    providerRequestId: providerRequest.providerRequestId,
    state: 'FAILED',
    code: 'PROVIDER_EXECUTION_FAILED',
    retryable: false,
  }
}

function pendingProviderIdentities(
  executions: readonly ProviderExecution[],
): Array<{ providerId: BuyerDiscoveryProviderId; providerRequestId: string }> {
  return executions
    .filter((item) => item.result.state === 'PENDING')
    .map(({ request }) => ({ providerId: request.providerId, providerRequestId: request.providerRequestId }))
    .sort(compareProviderIdentity)
}

const LIVE_DISCOVERY_PROVIDER_ERROR_CODES: ReadonlySet<string> = new Set<LiveDiscoveryProviderErrorCode>([
  'PROVIDER_CONFIGURATION_INVALID',
  'PROVIDER_REQUEST_INVALID',
  'PROVIDER_AUTHENTICATION_FAILED',
  'PROVIDER_AUTHORIZATION_FAILED',
  'PROVIDER_CREDIT_EXHAUSTED',
  'PROVIDER_RATE_LIMITED',
  'PROVIDER_RESPONSE_INVALID',
  'PROVIDER_UPSTREAM_FAILED',
  'PROVIDER_REQUEST_TIMEOUT',
  'PROVIDER_POLL_DEADLINE_EXCEEDED',
  'PROVIDER_POLL_STATE_INVALID',
  'PROVIDER_SUBMISSION_UNKNOWN',
  'PROVIDER_REMOTE_FAILED',
])

function sanitizedLiveProviderError(
  caught: unknown,
): { code: LiveDiscoveryProviderErrorCode; retryable: boolean } | undefined {
  if (typeof caught !== 'object' || caught === null) return undefined
  try {
    const candidate = caught as { name?: unknown; code?: unknown; retryable?: unknown }
    const name = candidate.name
    const code = candidate.code
    const retryable = candidate.retryable
    if (name !== 'LiveDiscoveryProviderError'
      || typeof code !== 'string'
      || !LIVE_DISCOVERY_PROVIDER_ERROR_CODES.has(code)
      || typeof retryable !== 'boolean') return undefined
    return { code: code as LiveDiscoveryProviderErrorCode, retryable }
  } catch {
    return undefined
  }
}

function providerNormalizationError(
  completion: ProviderCompletion,
  caught: unknown,
): BuyerDiscoveryShadowError {
  if (caught instanceof BuyerDiscoveryShadowError
    && caught.code === 'PROVIDER_NORMALIZATION_FAILED'
    && caught.providerId === completion.request.providerId
    && caught.providerRequestId === completion.request.providerRequestId) return caught
  return new BuyerDiscoveryShadowError(
    'PROVIDER_NORMALIZATION_FAILED',
    completion.request.providerId,
    completion.request.providerRequestId,
  )
}

function isTimestamp(value: string): boolean {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))
}

function isFingerprint(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value)
}

function compareProviderIdentity(
  left: { providerId: string; providerRequestId: string },
  right: { providerId: string; providerRequestId: string },
): number {
  return compareCodeUnits(`${left.providerId}\u0000${left.providerRequestId}`, `${right.providerId}\u0000${right.providerRequestId}`)
}

function compareProviderWarnings(left: BuyerDiscoveryProviderWarning, right: BuyerDiscoveryProviderWarning): number {
  return compareCodeUnits(
    `${left.providerId}\u0000${left.providerRequestId}\u0000${left.providerRecordId}\u0000${left.code}\u0000${left.missingFields.join('\u0000')}`,
    `${right.providerId}\u0000${right.providerRequestId}\u0000${right.providerRecordId}\u0000${right.code}\u0000${right.missingFields.join('\u0000')}`,
  )
}

function compareTradeWarnings(left: BuyerDiscoveryTradeWarning, right: BuyerDiscoveryTradeWarning): number {
  return compareCodeUnits(
    `${left.providerRequestId}\u0000${left.providerRecordId}\u0000${left.code}\u0000${left.missingFields.join('\u0000')}`,
    `${right.providerRequestId}\u0000${right.providerRecordId}\u0000${right.code}\u0000${right.missingFields.join('\u0000')}`,
  )
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function jsonValue(value: unknown): RawDiscoveryEvidence['payload'] {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (Array.isArray(value)) return value.map(jsonValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonValue(item)]))
  }
  throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
}
