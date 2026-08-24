import {
  buildTradeRelationshipTimeline,
  createDiscoveryRunDefinition,
  createCanonicalCandidateCompany,
  createRawDiscoveryEvidence,
  DEFAULT_TRADE_PURCHASE_TIMING_POLICY,
  deriveTradePurchaseTimingSignals,
  evaluateActiveBuyerRanking,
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
  ActiveBuyerRankingInput,
  ActiveBuyerRankingSnapshot,
  CanonicalCandidateCompany,
  CanonicalTradeShipmentEvidence,
  DiscoveryRunDefinition,
  ProviderQueryPackageV2,
  RawDiscoveryEvidence,
  RawTradeEvidence,
  SearchIntentV2,
  TradePurchaseTimingResult,
  TradeRelationshipTimeline,
} from '@aivoya/contracts'
import { providerQueryPlanV2Schema } from '@aivoya/contracts'

import {
  buildActiveBuyerRankingAvailabilityWarnings,
  buildActiveBuyerRankingInputs,
  buildActiveBuyerRankingInputsWithOrigins,
  type ActiveBuyerNonTradeDemandArtifact,
  type ActiveBuyerNonTradeDemandOrigin,
  type ActiveBuyerResolvedIdentity,
  type ActiveBuyerTradeProductMapping,
  type ActiveBuyerRankingAvailabilityWarning,
} from './active-buyer-ranking-adapter.js'
import {
  compileBuyerCohortProviderPlan,
  decideVariantExpansion,
  DEFAULT_BUYER_COHORT_PROVIDER_BUDGET,
  fingerprintProviderQueryPackage,
  projectProviderPackageRequest,
} from './buyer-cohort-provider-plan.js'
import type { LiveDiscoveryProviderErrorCode } from './live-discovery-provider-error.js'
import type {
  SearchIntentInterpretation,
  SearchIntentInterpreter,
  SearchIntentInterpreterInput,
} from './search-intent-interpreter.js'

export type BuyerDiscoveryProviderId = 'importyeti' | 'outscraper' | 'apollo_organizations'

export interface BuyerDiscoveryProviderRequest {
  providerId: BuyerDiscoveryProviderId
  providerRequestId: string
  variantKey?: string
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
  /** Immutable V2 shadow authorization identity for the originating search request. */
  searchJobId?: string
  requestFingerprint?: string
  legacySearchJobId?: string
  startedAt: string
  completedAt: string
  productProfile: { version: string; fingerprint: string }
  searchStrategy: { version: string; fingerprint: string }
  scoreComparisonModel?: { model: string; version: string; fingerprint: string }
  providerRequests?: readonly BuyerDiscoveryProviderRequest[]
  intentV2?: SearchIntentV2
  providerPackagesV2?: readonly ProviderQueryPackageV2[]
  intentInterpretation?: SearchIntentInterpreterInput
  tradeTimeline?: { additionWindowDays: number; inactivityThresholdDays: number }
  /** For deterministic replays when resolution/enrichment was performed outside this process. */
  activeBuyerRankingArtifacts?: ActiveBuyerRankingIdentityEnrichmentArtifacts
  /** Injected V2-only typed demand evidence; validation and scoring occur in the ranking adapter. */
  nonTradeDemandArtifacts?: readonly ActiveBuyerNonTradeDemandArtifact[]
  signal?: AbortSignal
}

export interface ActiveBuyerRankingIdentityEnrichmentArtifacts {
  resolvedIdentities: readonly ActiveBuyerResolvedIdentity[]
  contactEnrichmentResponses?: Parameters<typeof buildActiveBuyerRankingInputs>[0]['contactEnrichmentResponses']
  tradeProductMappings?: readonly ActiveBuyerTradeProductMapping[]
  scoreComparisons?: readonly ActiveBuyerRankingScoreComparison[]
}

export interface ActiveBuyerRankingScoreComparison {
  tenantId: string
  companyId: string
  discoveryRunId: string
  searchJobId: string
  model: string
  modelVersion: string
  modelFingerprint: string
  asOf: string
  observedAt: string
  legacyPriority?: number | null
  buyerIntelligenceOverall?: number | null
  qualificationV2Overall?: number | null
}

export interface ActiveBuyerRankingShadowComparison extends ActiveBuyerRankingScoreComparison {
  activeBuyerRanking: ActiveBuyerRankingSnapshot
}

export interface BuyerDiscoveryProviderVariantCounts {
  providerId: BuyerDiscoveryProviderId
  providerRequestId: string
  variantKey: string
  rawCandidates: number
  uniqueCompanies: number
  rejectedCandidates: number
  enrichedCompanies?: number
  highIntentCandidates?: number
}

export interface ActiveBuyerRankingShadowPersistenceInput {
  tenantId: string
  searchJobId?: string
  requestFingerprint?: string
  run: DiscoveryRunDefinition
  canonicalPersistence: DiscoveryShadowPersistenceResult
  providerOutcomes: readonly ProviderAttemptOutcome[]
  providerVariantCounts: readonly BuyerDiscoveryProviderVariantCounts[]
  activeBuyerRankings: readonly ActiveBuyerRankingSnapshot[]
  comparisons: readonly ActiveBuyerRankingShadowComparison[]
  rawDiscoveryEvidence: readonly RawDiscoveryEvidence[]
  tradeShipments: readonly CanonicalTradeShipmentEvidence[]
  contactEnrichmentResponses: NonNullable<ActiveBuyerRankingIdentityEnrichmentArtifacts['contactEnrichmentResponses']>
  nonTradeDemandOrigins: readonly ActiveBuyerRankingShadowNonTradeDemandOrigin[]
}

export interface ActiveBuyerRankingShadowNonTradeDemandOrigin extends ActiveBuyerNonTradeDemandOrigin {
  discoveryRunId: string
}

export interface ActiveBuyerRankingShadowAuthorizationInput {
  tenantId: string
  searchJobId?: string
  requestFingerprint?: string
  productProfileFingerprint: string
  searchStrategyFingerprint: string
}

export interface ActiveBuyerRankingShadowPersistencePort {
  authorize?(input: ActiveBuyerRankingShadowAuthorizationInput): void
  persist(input: ActiveBuyerRankingShadowPersistenceInput): Promise<unknown>
}

/**
 * Runs only after candidate finalization. Implementations resolve every candidate first, then contact-enrich
 * each unique resolved company at most once, excluding the caller-supplied companies already attempted.
 */
export interface ActiveBuyerRankingIdentityEnrichmentPort {
  resolve(input: {
    tenantId: string
    asOf: string
    discoveryRun: DiscoveryRunDefinition
    candidates: readonly CanonicalCandidateCompany[]
    rawDiscoveryEvidence: readonly RawDiscoveryEvidence[]
    /** Resolve every candidate, but do not repeat contact enrichment for these resolved companies. */
    skipContactEnrichmentFor: readonly ActiveBuyerResolvedCompanyKey[]
    signal?: AbortSignal
  }): Promise<ActiveBuyerRankingIdentityEnrichmentArtifacts>
}

export interface ActiveBuyerResolvedCompanyKey {
  resolvedCompanyId: string
  resolvedCompanyFingerprint: string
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
    purchaseTimingSignals: TradePurchaseTimingResult[]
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
    /** Non-durable candidates from providers that completed in this attempt. */
    rawEvidence?: RawDiscoveryEvidence[]
    candidates?: CanonicalCandidateCompany[]
    providerWarnings?: BuyerDiscoveryProviderWarning[]
    intentInterpretation?: SearchIntentInterpretation
    activeBuyerRanking?: {
      status: 'PARTIAL'
      availabilityWarnings: ActiveBuyerRankingAvailabilityWarning[]
    }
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
    intentInterpretation?: SearchIntentInterpretation
    activeBuyerRanking?:
      | {
        status: 'INPUTS_AVAILABLE'
        inputs: ActiveBuyerRankingInput[]
        snapshots: ActiveBuyerRankingSnapshot[]
        comparisons: ActiveBuyerRankingShadowComparison[]
        availabilityWarnings: ActiveBuyerRankingAvailabilityWarning[]
      }
      | { status: 'IDENTITY_UNAVAILABLE'; availabilityWarnings: ActiveBuyerRankingAvailabilityWarning[] }
    providerVariantCounts?: BuyerDiscoveryProviderVariantCounts[]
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

type RankingArtifactCache = {
  attemptedCandidateKeys: Set<string>
  identityEnrichmentUnavailable: boolean
  identityByCandidateKey: Map<string, Omit<ActiveBuyerResolvedIdentity, 'candidateId' | 'candidateFingerprint'>>
  enrichedResolvedCompaniesByKey: Map<string, ActiveBuyerResolvedCompanyKey>
  contactResponsesByCompanyKey: Map<string, NonNullable<ActiveBuyerRankingIdentityEnrichmentArtifacts['contactEnrichmentResponses']>[number]>
  tradeMappingsByKey: Map<string, ActiveBuyerTradeProductMapping>
  comparisonsByCompanyId: Map<string, ActiveBuyerRankingScoreComparison>
}

type PreparedProvider = ({
    rawRowCount: number
    rejectedRowCount: number
  } & (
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
  }))

type PreparedApolloOrganizations = {
  rawEvidence: RawDiscoveryEvidence[]
  candidateDrafts: PreparedOutscraperCanonicalCandidates['candidateDrafts']
  warnings: Array<{ code: string; providerRecordId: string; missingFields: string[] }>
}

export class BuyerDiscoveryShadowOrchestrator {
  private readonly providers = new Map<BuyerDiscoveryProviderId, BuyerDiscoveryProviderPort>()
  private readonly persistence: DiscoveryShadowPersistencePort | undefined
  private readonly tradeNormalizer: BuyerDiscoveryTradeNormalizationPort | undefined
  private readonly intentInterpreter: SearchIntentInterpreter | undefined
  private readonly identityEnrichment: ActiveBuyerRankingIdentityEnrichmentPort | undefined
  private readonly rankingPersistence: ActiveBuyerRankingShadowPersistencePort | undefined

  constructor(input: {
    providers: readonly BuyerDiscoveryProviderPort[]
    persistence?: DiscoveryShadowPersistencePort
    tradeNormalizer?: BuyerDiscoveryTradeNormalizationPort
    intentInterpreter?: SearchIntentInterpreter
    identityEnrichment?: ActiveBuyerRankingIdentityEnrichmentPort
    rankingPersistence?: ActiveBuyerRankingShadowPersistencePort
  }) {
    for (const provider of input.providers) {
      if (this.providers.has(provider.providerId)) {
        throw new BuyerDiscoveryShadowError('INVALID_REQUEST', provider.providerId)
      }
      this.providers.set(provider.providerId, provider)
    }
    this.persistence = input.persistence
    this.tradeNormalizer = input.tradeNormalizer
    this.intentInterpreter = input.intentInterpreter
    this.identityEnrichment = input.identityEnrichment
    this.rankingPersistence = input.rankingPersistence
  }

  async run(input: BuyerDiscoveryShadowRequest): Promise<BuyerDiscoveryShadowResult> {
    const normalizedRequest = normalizeRequest(input, this.providers)
    if (input.intentV2 && this.rankingPersistence?.authorize) {
      this.rankingPersistence.authorize({
        tenantId: normalizedRequest.tenantId,
        ...(normalizedRequest.searchJobId ? { searchJobId: normalizedRequest.searchJobId } : {}),
        ...(normalizedRequest.requestFingerprint ? { requestFingerprint: normalizedRequest.requestFingerprint } : {}),
        productProfileFingerprint: normalizedRequest.productProfile.fingerprint,
        searchStrategyFingerprint: normalizedRequest.searchStrategy.fingerprint,
      })
    }
    const rankingArtifactCache = createRankingArtifactCache()
    assertNotCancelled(input.signal)
    const providerWaves = input.intentV2
      ? buildDeterministicProviderWaves(normalizedRequest.providerRequests)
      : [normalizedRequest.providerRequests]
    const executedRequests: BuyerDiscoveryProviderRequest[] = []
    const settledExecutions: PromiseSettledResult<ProviderExecution>[] = []
    const intentInterpretation = input.intentInterpretation
      ? interpretShadowIntent(input.intentInterpretation, this.intentInterpreter)
      : undefined

    for (const [waveIndex, wave] of providerWaves.entries()) {
      const waveRequest = { ...normalizedRequest, providerRequests: wave }
      const settledWave = await Promise.allSettled(wave.map((providerRequest) =>
        executeProviderRequest(waveRequest, providerRequest, this.providers, input.signal)))
      executedRequests.push(...wave)
      settledExecutions.push(...settledWave)
      assertNotCancelled(input.signal)
      if (settledWave.some((item) => item.status === 'rejected'
        || (item.status === 'fulfilled' && item.value.result.state !== 'COMPLETED'))) break
      if (waveIndex === providerWaves.length - 1) break
      const cumulativeRequest = { ...normalizedRequest, providerRequests: [...executedRequests].sort(compareProviderIdentity) }
      const cumulativeResults = settledExecutions.flatMap((item) => item.status === 'fulfilled' ? [item.value] : [])
        .sort((left, right) => compareProviderIdentity(left.request, right.request)) as ProviderCompletion[]
      const shouldExpand = await this.shouldExpandVariants(
        input,
        cumulativeRequest,
        cumulativeResults,
        rankingArtifactCache,
      )
      if (!shouldExpand) break
    }
    assertNotCancelled(input.signal)
    const settledIntentInterpretation = intentInterpretation ? await intentInterpretation : undefined
    assertNotCancelled(input.signal)
    const request = {
      ...normalizedRequest,
      providerRequests: [...executedRequests].sort(compareProviderIdentity),
    }
    const providerOutcomes = settledExecutions.map((item, index) => toProviderAttemptOutcome(executedRequests[index]!, item))
      .sort(compareProviderIdentity)
    const providerResults = settledExecutions.flatMap((item) => item.status === 'fulfilled' ? [item.value] : [])
      .sort((left, right) => compareProviderIdentity(left.request, right.request))
    const pendingProviderRequests = pendingProviderIdentities(providerResults)
    if (providerOutcomes.some((item) => item.state !== 'COMPLETED')) {
      const completedCompletions = providerResults.filter((execution): execution is ProviderCompletion =>
        execution.result.state === 'COMPLETED')
      const partialArtifacts = completedCompletions.length > 0
        ? prepareNonDurableArtifacts(request, completedCompletions)
        : undefined
      return {
        state: 'PARTIAL',
        tenantId: request.tenantId,
        providerOutcomes,
        pendingProviderRequests,
        ...(partialArtifacts ?? {}),
        ...(settledIntentInterpretation ? { intentInterpretation: settledIntentInterpretation } : {}),
        ...(input.intentV2 ? {
          activeBuyerRanking: {
            status: 'PARTIAL' as const,
            availabilityWarnings: buildActiveBuyerRankingAvailabilityWarnings(providerOutcomes),
          },
        } : {}),
      }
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
    const trade = buildTradeReport(request, completions, this.tradeNormalizer, input.intentV2 !== undefined)
    const discoveryRun = createDiscoveryRunDefinition({
      draft: discoveryRunDraft(request, preparedProviders, providerWarnings),
      evidence: rawEvidence,
    })
    const finalizedProviders = preparedProviders.map((item) => {
      try {
        return { item, candidates: finalizeProvider(discoveryRun, item) }
      } catch (error) {
        const completion = completions.find(({ request: providerRequest }) =>
          providerRequest.providerId === item.providerId && providerRequest.providerRequestId === item.providerRequestId)
        if (!completion) throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
        throw providerNormalizationError(completion, error)
      }
    })
    const candidates = distinctById(finalizedProviders.flatMap(({ candidates: providerCandidates }) => providerCandidates))

    let rankingArtifacts: ActiveBuyerRankingIdentityEnrichmentArtifacts | undefined
    if (input.intentV2) {
      try {
        rankingArtifacts = await this.resolveRankingArtifacts(
          input, request, discoveryRun, candidates, rawEvidence, rankingArtifactCache,
        )
      } catch (error) {
        // Identity/enrichment is a ranking sidecar; a temporary outage must not fabricate inputs or fail discovery.
        assertNotCancelled(input.signal)
        if (error instanceof BuyerDiscoveryShadowError) throw error
        rankingArtifacts = undefined
      }
    }
    assertNotCancelled(input.signal)
    const rankingInputBuild = input.intentV2 && rankingArtifacts
      ? buildActiveBuyerRankingInputsWithOrigins({
        tenantId: request.tenantId,
        searchIntent: input.intentV2,
        asOf: request.completedAt,
        candidates,
        resolvedIdentities: rankingArtifacts.resolvedIdentities,
        rawDiscoveryEvidence: rawEvidence,
        providerOutcomes,
        ...(trade.status === 'NORMALIZED_NON_DURABLE' ? {
          tradeShipments: trade.shipments,
          tradeTimelines: trade.buyerTimelines,
          tradePurchaseTimingResults: trade.purchaseTimingSignals,
        } : {}),
        ...(rankingArtifacts.contactEnrichmentResponses ? { contactEnrichmentResponses: rankingArtifacts.contactEnrichmentResponses } : {}),
        ...(rankingArtifacts.tradeProductMappings ? { tradeProductMappings: rankingArtifacts.tradeProductMappings } : {}),
        ...(input.nonTradeDemandArtifacts ? { nonTradeDemandArtifacts: input.nonTradeDemandArtifacts } : {}),
      })
      : undefined
    const rankingEvaluation = rankingInputBuild
      ? attachRankingScoreComparisons(request, discoveryRun, rankingArtifacts!, rankingInputBuild.inputs)
      : undefined
    const rankingInputs = rankingEvaluation?.inputs
    const rankingSnapshots = rankingInputs?.map(evaluateActiveBuyerRanking) ?? []
    const rankingComparisons = rankingSnapshots.flatMap((snapshot) => {
      const comparison = rankingEvaluation?.comparisonsByCompanyId.get(snapshot.companyId)
      return comparison ? [toRankingShadowComparison(snapshot, comparison)] : []
    })
    const activeBuyerRanking = rankingInputs ? {
      status: 'INPUTS_AVAILABLE' as const,
      inputs: rankingInputs,
      snapshots: rankingSnapshots,
      comparisons: rankingComparisons,
      availabilityWarnings: buildActiveBuyerRankingAvailabilityWarnings(providerOutcomes),
    } : input.intentV2 ? {
      status: 'IDENTITY_UNAVAILABLE' as const,
      availabilityWarnings: identityUnavailableWarnings(request, providerOutcomes),
    } : undefined
    const providerVariantCounts = input.intentV2
      ? buildProviderVariantCounts(request, finalizedProviders, rankingArtifacts, rankingSnapshots)
      : undefined

    assertNotCancelled(input.signal)
    const persisted = this.persistence
      ? await this.persistence.persist({
        tenantId: request.tenantId,
        evidence: rawEvidence,
        run: discoveryRun,
        candidates,
      })
      : undefined
    if (persisted) assertCanonicalPersistenceAcknowledgement(persisted, discoveryRun, candidates)
    assertNotCancelled(input.signal)
    if (persisted && input.intentV2 && providerVariantCounts && this.rankingPersistence) {
      const sidecarInput: ActiveBuyerRankingShadowPersistenceInput = {
        tenantId: request.tenantId,
        ...(request.searchJobId ? { searchJobId: request.searchJobId } : {}),
        ...(request.requestFingerprint ? { requestFingerprint: request.requestFingerprint } : {}),
        run: discoveryRun,
        canonicalPersistence: persisted,
        providerOutcomes,
        providerVariantCounts,
        activeBuyerRankings: rankingSnapshots,
        comparisons: rankingComparisons,
        rawDiscoveryEvidence: rawEvidence,
        tradeShipments: trade.status === 'NORMALIZED_NON_DURABLE' ? trade.shipments : [],
        contactEnrichmentResponses: rankingArtifacts?.contactEnrichmentResponses ?? [],
        nonTradeDemandOrigins: (rankingInputBuild?.nonTradeDemandOrigins ?? []).map((origin) => ({
          ...origin,
          discoveryRunId: discoveryRun.id,
        })),
      }
      assertRankingPersistenceClosure(sidecarInput)
      await this.rankingPersistence.persist(sidecarInput)
    }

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
      ...(settledIntentInterpretation ? { intentInterpretation: settledIntentInterpretation } : {}),
      ...(activeBuyerRanking ? { activeBuyerRanking } : {}),
      ...(providerVariantCounts ? { providerVariantCounts } : {}),
      persistence: persisted ? { status: 'PERSISTED', ...persisted } : { status: 'NOT_REQUESTED' },
    }
  }

  private async resolveRankingArtifacts(
    input: BuyerDiscoveryShadowRequest,
    request: NormalizedRequest,
    discoveryRun: DiscoveryRunDefinition,
    candidates: readonly CanonicalCandidateCompany[],
    rawDiscoveryEvidence: readonly RawDiscoveryEvidence[],
    cache: RankingArtifactCache,
    allowEmptyCandidateSet = false,
  ): Promise<ActiveBuyerRankingIdentityEnrichmentArtifacts | undefined> {
    if (input.activeBuyerRankingArtifacts) return input.activeBuyerRankingArtifacts
    if (!this.identityEnrichment) return undefined
    if (cache.identityEnrichmentUnavailable) return undefined
    const candidatesByKey = new Map(candidates.map((candidate) => [stableCandidateIdentityKey(candidate), candidate]))
    if (candidatesByKey.size === 0) {
      return allowEmptyCandidateSet ? materializeRankingArtifacts(cache, candidatesByKey, discoveryRun.id) : undefined
    }
    const unseenCandidates = [...candidatesByKey.entries()].flatMap(([key, candidate]) => {
      if (cache.attemptedCandidateKeys.has(key)) return []
      cache.attemptedCandidateKeys.add(key)
      return [candidate]
    })
    if (unseenCandidates.length > 0) {
      let resolved: ActiveBuyerRankingIdentityEnrichmentArtifacts
      try {
        resolved = await this.identityEnrichment.resolve({
          tenantId: request.tenantId,
          asOf: request.completedAt,
          discoveryRun,
          candidates: unseenCandidates,
          rawDiscoveryEvidence,
          skipContactEnrichmentFor: [...cache.enrichedResolvedCompaniesByKey.values()]
            .sort((left, right) => compareCodeUnits(resolvedCompanyKey(left), resolvedCompanyKey(right))),
          ...(input.signal ? { signal: input.signal } : {}),
        })
      } catch (error) {
        cache.identityEnrichmentUnavailable = true
        throw error
      }
      mergeRankingArtifacts(cache, unseenCandidates, resolved, discoveryRun.id)
    }
    return materializeRankingArtifacts(cache, candidatesByKey, discoveryRun.id)
  }

  private async shouldExpandVariants(
    input: BuyerDiscoveryShadowRequest,
    request: NormalizedRequest,
    completions: readonly ProviderCompletion[],
    cache: RankingArtifactCache,
  ): Promise<boolean> {
    if (!input.intentV2 || !this.identityEnrichment) return false
    const preparedProviders = completions.map((completion) => prepareProvider(request, completion))
    const rawEvidence = distinctById(preparedProviders.flatMap(({ prepared }) => prepared.rawEvidence))
    const providerWarnings = providerWarningReport(preparedProviders)
    const discoveryRun = createDiscoveryRunDefinition({
      draft: discoveryRunDraft(request, preparedProviders, providerWarnings),
      evidence: rawEvidence,
    })
    const finalizedProviders = preparedProviders.map((item) => ({
      item,
      candidates: finalizeProvider(discoveryRun, item),
    }))
    const candidates = distinctById(finalizedProviders.flatMap(({ candidates: values }) => values))
    let artifacts: ActiveBuyerRankingIdentityEnrichmentArtifacts | undefined
    try {
      artifacts = await this.resolveRankingArtifacts(
        input, request, discoveryRun, candidates, rawEvidence, cache, true,
      )
    } catch (error) {
      assertNotCancelled(input.signal)
      if (error instanceof BuyerDiscoveryShadowError) throw error
      return false
    }
    if (!artifacts) return false
    const trade = buildTradeReport(request, completions, this.tradeNormalizer, true)
    const rankingInputs = buildActiveBuyerRankingInputs({
      tenantId: request.tenantId,
      searchIntent: input.intentV2,
      asOf: request.completedAt,
      candidates,
      resolvedIdentities: artifacts.resolvedIdentities,
      rawDiscoveryEvidence: rawEvidence,
      providerOutcomes: completions.map(({ request: providerRequest }) => ({
        providerId: providerRequest.providerId,
        providerRequestId: providerRequest.providerRequestId,
        state: 'COMPLETED' as const,
      })),
      ...(trade.status === 'NORMALIZED_NON_DURABLE' ? {
        tradeShipments: trade.shipments,
        tradeTimelines: trade.buyerTimelines,
        tradePurchaseTimingResults: trade.purchaseTimingSignals,
      } : {}),
      ...(artifacts.contactEnrichmentResponses ? { contactEnrichmentResponses: artifacts.contactEnrichmentResponses } : {}),
      ...(artifacts.tradeProductMappings ? { tradeProductMappings: artifacts.tradeProductMappings } : {}),
      ...(input.nonTradeDemandArtifacts ? { nonTradeDemandArtifacts: input.nonTradeDemandArtifacts } : {}),
    })
    const snapshots = rankingInputs.map(evaluateActiveBuyerRanking)
    const counts = buildProviderVariantCounts(request, finalizedProviders, artifacts, snapshots)
    return decideVariantExpansion(counts.map((item) => ({
      ...item,
      state: 'completed' as const,
      enrichedCompanies: item.enrichedCompanies ?? 0,
      highIntentCandidates: item.highIntentCandidates ?? 0,
      callsUsed: 1,
      creditsUsed: 1,
    })), DEFAULT_BUYER_COHORT_PROVIDER_BUDGET, {
      uniqueCompanies: new Set(artifacts.resolvedIdentities.map(({ resolvedCompanyId }) => resolvedCompanyId)).size,
      highIntentCandidates: new Set(snapshots
        .filter(({ tier }) => tier === 'high_active_intent')
        .map(({ companyId }) => companyId)).size,
    }) === 'expand'
  }
}

function prepareNonDurableArtifacts(
  request: NormalizedRequest,
  completions: readonly ProviderCompletion[],
): Pick<Extract<BuyerDiscoveryShadowResult, { state: 'PARTIAL' }>, 'rawEvidence' | 'candidates' | 'providerWarnings'> {
  const preparedProviders = completions.map((completion) => {
    try {
      return prepareProvider(request, completion)
    } catch (error) {
      throw providerNormalizationError(completion, error)
    }
  })
  const rawEvidence = distinctById(preparedProviders.flatMap(({ prepared }) => prepared.rawEvidence))
  const providerWarnings = providerWarningReport(preparedProviders)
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
  return { rawEvidence, candidates, providerWarnings }
}

function buildDeterministicProviderWaves(
  providerRequests: readonly BuyerDiscoveryProviderRequest[],
): BuyerDiscoveryProviderRequest[][] {
  const byProvider = new Map<BuyerDiscoveryProviderId, BuyerDiscoveryProviderRequest[]>()
  for (const request of providerRequests) {
    const values = byProvider.get(request.providerId) ?? []
    values.push(request)
    byProvider.set(request.providerId, values)
  }
  const providers = [...byProvider.keys()].sort(compareCodeUnits)
  const waveCount = Math.max(...[...byProvider.values()].map(({ length }) => length))
  return Array.from({ length: waveCount }, (_, index) => providers.flatMap((providerId) => {
    const request = byProvider.get(providerId)?.[index]
    return request ? [request] : []
  }))
}

function createRankingArtifactCache(): RankingArtifactCache {
  return {
    attemptedCandidateKeys: new Set(),
    identityEnrichmentUnavailable: false,
    identityByCandidateKey: new Map(),
    enrichedResolvedCompaniesByKey: new Map(),
    contactResponsesByCompanyKey: new Map(),
    tradeMappingsByKey: new Map(),
    comparisonsByCompanyId: new Map(),
  }
}

function stableCandidateIdentityKey(candidate: CanonicalCandidateCompany): string {
  const identities = candidate.providerIdentities.map((identity) => [
    identity.providerId,
    identity.providerCompanyId ?? '',
    identity.providerListingId ?? '',
    identity.providerTradeBuyerId ?? '',
  ].join('\u0000')).sort(compareCodeUnits)
  return canonicalJson(identities.length > 0 ? identities : [candidate.fingerprint])
}

function resolvedCompanyKey(company: ActiveBuyerResolvedCompanyKey): string {
  return `${company.resolvedCompanyId}\u0000${company.resolvedCompanyFingerprint}`
}

function mergeRankingArtifacts(
  cache: RankingArtifactCache,
  candidates: readonly CanonicalCandidateCompany[],
  artifacts: ActiveBuyerRankingIdentityEnrichmentArtifacts,
  discoveryRunId: string,
): void {
  const candidateById = new Map(candidates.map((candidate) => [candidate.id, candidate]))
  for (const identity of artifacts.resolvedIdentities) {
    const candidate = candidateById.get(identity.candidateId)
    if (!candidate || candidate.fingerprint !== identity.candidateFingerprint) {
      throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    }
    const key = stableCandidateIdentityKey(candidate)
    const cached = cache.identityByCandidateKey.get(key)
    const projection = {
      resolvedCompanyId: identity.resolvedCompanyId,
      resolvedCompanyFingerprint: identity.resolvedCompanyFingerprint,
    }
    if (cached && canonicalJson(cached) !== canonicalJson(projection)) {
      throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    }
    cache.identityByCandidateKey.set(key, projection)
    cache.enrichedResolvedCompaniesByKey.set(resolvedCompanyKey(projection), projection)
  }
  for (const response of artifacts.contactEnrichmentResponses ?? []) {
    const key = resolvedCompanyKey({
      resolvedCompanyId: response.verifiedCompanyId,
      resolvedCompanyFingerprint: response.verifiedCompanyFingerprint,
    })
    if (!cache.enrichedResolvedCompaniesByKey.has(key)) throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    const duplicateResponse = [...cache.contactResponsesByCompanyKey.values()]
      .find(({ responseId }) => responseId === response.responseId)
    if (duplicateResponse && canonicalJson(duplicateResponse) !== canonicalJson(response)) {
      throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    }
    const existing = cache.contactResponsesByCompanyKey.get(key)
    if (existing) {
      // Exact artifact replay is idempotent; any distinct artifact means the resolver violated the skip contract.
      if (canonicalJson(existing) !== canonicalJson(response)) throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
      continue
    }
    cache.contactResponsesByCompanyKey.set(key, response)
  }
  for (const mapping of artifacts.tradeProductMappings ?? []) {
    const key = `${mapping.companyId}\u0000${mapping.shipment.shipmentId}\u0000${mapping.intentTaxonomy.fingerprint}`
    const existing = cache.tradeMappingsByKey.get(key)
    if (existing && canonicalJson(existing) !== canonicalJson(mapping)) throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    cache.tradeMappingsByKey.set(key, mapping)
  }
  for (const comparison of artifacts.scoreComparisons ?? []) {
    if (comparison.discoveryRunId !== discoveryRunId) throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    const existing = cache.comparisonsByCompanyId.get(comparison.companyId)
    if (existing && canonicalJson({ ...existing, discoveryRunId: undefined })
      !== canonicalJson({ ...comparison, discoveryRunId: undefined })) {
      throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    }
    cache.comparisonsByCompanyId.set(comparison.companyId, comparison)
  }
}

function materializeRankingArtifacts(
  cache: RankingArtifactCache,
  candidatesByKey: ReadonlyMap<string, CanonicalCandidateCompany>,
  discoveryRunId: string,
): ActiveBuyerRankingIdentityEnrichmentArtifacts {
  return {
    resolvedIdentities: [...candidatesByKey.entries()].flatMap(([key, candidate]) => {
      const identity = cache.identityByCandidateKey.get(key)
      return identity ? [{
        candidateId: candidate.id,
        candidateFingerprint: candidate.fingerprint,
        ...identity,
      }] : []
    }),
    contactEnrichmentResponses: [...cache.contactResponsesByCompanyKey.values()],
    tradeProductMappings: [...cache.tradeMappingsByKey.values()],
    scoreComparisons: [...cache.comparisonsByCompanyId.values()].map((comparison) => ({
      ...comparison,
      discoveryRunId,
    })),
  }
}

function attachRankingScoreComparisons(
  request: NormalizedRequest,
  discoveryRun: DiscoveryRunDefinition,
  artifacts: ActiveBuyerRankingIdentityEnrichmentArtifacts,
  inputs: readonly ActiveBuyerRankingInput[],
): { inputs: ActiveBuyerRankingInput[]; comparisonsByCompanyId: ReadonlyMap<string, ActiveBuyerRankingScoreComparison> } {
  const inputCompanyIds = new Set(inputs.map(({ companyId }) => companyId))
  const byCompanyId = new Map<string, ActiveBuyerRankingScoreComparison>()
  for (const comparison of artifacts.scoreComparisons ?? []) {
    if (comparison.tenantId !== request.tenantId || !inputCompanyIds.has(comparison.companyId)
      || byCompanyId.has(comparison.companyId)
      || comparison.discoveryRunId !== discoveryRun.id
      || !request.legacySearchJobId || comparison.searchJobId !== request.legacySearchJobId
      || !request.scoreComparisonModel
      || comparison.model !== request.scoreComparisonModel.model
      || comparison.modelVersion !== request.scoreComparisonModel.version
      || comparison.modelFingerprint !== request.scoreComparisonModel.fingerprint
      || comparison.asOf !== request.completedAt
      || !isTimestamp(comparison.observedAt)
      || Date.parse(comparison.observedAt) < Date.parse(request.startedAt)
      || Date.parse(comparison.observedAt) > Date.parse(request.completedAt)
      || !isOptionalScore(comparison.legacyPriority)
      || !isOptionalScore(comparison.buyerIntelligenceOverall)
      || !isOptionalScore(comparison.qualificationV2Overall)) {
      throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    }
    byCompanyId.set(comparison.companyId, comparison)
  }
  return { comparisonsByCompanyId: byCompanyId, inputs: inputs.map((rankingInput) => {
    const comparison = byCompanyId.get(rankingInput.companyId)
    return comparison ? {
      ...rankingInput,
      ...(comparison.legacyPriority !== undefined ? { legacyPriority: comparison.legacyPriority } : {}),
      ...(comparison.buyerIntelligenceOverall !== undefined
        ? { buyerIntelligenceOverall: comparison.buyerIntelligenceOverall }
        : {}),
      ...(comparison.qualificationV2Overall !== undefined
        ? { qualificationV2Overall: comparison.qualificationV2Overall }
        : {}),
    } : rankingInput
  }) }
}

function isOptionalScore(value: number | null | undefined): boolean {
  return value === undefined || value === null || (Number.isFinite(value) && value >= 0 && value <= 100)
}

function toRankingShadowComparison(
  snapshot: ActiveBuyerRankingSnapshot,
  comparison: ActiveBuyerRankingScoreComparison,
): ActiveBuyerRankingShadowComparison {
  return {
    ...comparison,
    activeBuyerRanking: snapshot,
  }
}

function buildProviderVariantCounts(
  request: NormalizedRequest,
  finalizedProviders: readonly { item: PreparedProvider; candidates: readonly CanonicalCandidateCompany[] }[],
  artifacts: ActiveBuyerRankingIdentityEnrichmentArtifacts | undefined,
  snapshots: readonly ActiveBuyerRankingSnapshot[],
): BuyerDiscoveryProviderVariantCounts[] {
  const resolvedCompanyByCandidate = new Map(
    (artifacts?.resolvedIdentities ?? []).map(({ candidateId, resolvedCompanyId }) => [candidateId, resolvedCompanyId]),
  )
  const enrichedCompanyIds = artifacts?.contactEnrichmentResponses === undefined
    ? undefined
    : new Set(artifacts.contactEnrichmentResponses
      .filter(({ status }) => status === 'COMPLETED')
      .map(({ verifiedCompanyId }) => verifiedCompanyId))
  const highIntentCompanyIds = new Set(snapshots
    .filter(({ tier }) => tier === 'high_active_intent')
    .map(({ companyId }) => companyId))

  return finalizedProviders.flatMap(({ item, candidates }) => {
    const providerRequest = request.providerRequests.find((candidate) =>
      candidate.providerId === item.providerId && candidate.providerRequestId === item.providerRequestId)
    if (!providerRequest?.variantKey) return []
    const rawCandidates = item.rawRowCount
    const uniqueCandidateIds = new Set(candidates.map(({ id }) => id))
    const resolvedCompanyIds = new Set([...uniqueCandidateIds].flatMap((candidateId) => {
      const companyId = resolvedCompanyByCandidate.get(candidateId)
      return companyId ? [companyId] : []
    }))
    return [{
      providerId: item.providerId,
      providerRequestId: item.providerRequestId,
      variantKey: providerRequest.variantKey,
      rawCandidates,
      uniqueCompanies: uniqueCandidateIds.size,
      rejectedCandidates: item.rejectedRowCount,
      ...(enrichedCompanyIds ? {
        enrichedCompanies: [...resolvedCompanyIds].filter((companyId) => enrichedCompanyIds.has(companyId)).length,
      } : {}),
      ...(artifacts ? {
        highIntentCandidates: [...resolvedCompanyIds].filter((companyId) => highIntentCompanyIds.has(companyId)).length,
      } : {}),
    }]
  }).sort(compareProviderIdentity)
}

function assertRankingPersistenceClosure(input: ActiveBuyerRankingShadowPersistenceInput): void {
  if (input.run.tenantId !== input.tenantId) throw new BuyerDiscoveryShadowError('PROVIDER_SCOPE_MISMATCH')
  if (input.canonicalPersistence.runId !== input.run.id) throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
  const providerRequests = new Set(input.providerOutcomes.map(({ providerId, providerRequestId }) =>
    `${providerId}\u0000${providerRequestId}`))
  for (const counts of input.providerVariantCounts) {
    if (!providerRequests.has(`${counts.providerId}\u0000${counts.providerRequestId}`)
      || !counts.variantKey.trim()
      || ![counts.rawCandidates, counts.uniqueCompanies, counts.rejectedCandidates,
        counts.enrichedCompanies, counts.highIntentCandidates]
        .every((value) => value === undefined || (Number.isInteger(value) && value >= 0))) {
      throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    }
  }
  const snapshots = new Map<string, ActiveBuyerRankingSnapshot>()
  for (const snapshot of input.activeBuyerRankings) {
    if (snapshot.tenantId !== input.tenantId || snapshots.has(snapshot.companyId)) {
      throw new BuyerDiscoveryShadowError('PROVIDER_SCOPE_MISMATCH')
    }
    snapshots.set(snapshot.companyId, snapshot)
  }
  for (const comparison of input.comparisons) {
    if (comparison.tenantId !== input.tenantId
      || snapshots.get(comparison.companyId) !== comparison.activeBuyerRanking) {
      throw new BuyerDiscoveryShadowError('PROVIDER_SCOPE_MISMATCH')
    }
  }
}

function identityUnavailableWarnings(
  request: NormalizedRequest,
  outcomes: readonly ProviderAttemptOutcome[],
): ActiveBuyerRankingAvailabilityWarning[] {
  const identityWarning: ActiveBuyerRankingAvailabilityWarning = {
    sourceType: 'public_business',
    providerId: 'identity_resolution',
    providerRequestId: request.discoveryRequestId ?? request.completedAt,
    state: 'PENDING',
    warning: 'identity_resolution_unavailable',
  }
  return [...buildActiveBuyerRankingAvailabilityWarnings(outcomes), identityWarning]
    .sort((left, right) => compareCodeUnits(left.providerId, right.providerId)
    || compareCodeUnits(left.providerRequestId, right.providerRequestId))
}

function assertCanonicalPersistenceAcknowledgement(
  persisted: DiscoveryShadowPersistenceResult,
  discoveryRun: DiscoveryRunDefinition,
  candidates: readonly CanonicalCandidateCompany[],
): void {
  const expectedCandidateIds = candidates.map(({ id }) => id).sort(compareCodeUnits)
  const acknowledgedCandidateIds = [...persisted.candidateIds].sort(compareCodeUnits)
  if (persisted.runId !== discoveryRun.id
    || acknowledgedCandidateIds.length !== expectedCandidateIds.length
    || acknowledgedCandidateIds.some((id, index) => id !== expectedCandidateIds[index])) {
    throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
  }
}

async function interpretShadowIntent(
  input: SearchIntentInterpreterInput | undefined,
  interpreter: SearchIntentInterpreter | undefined,
): Promise<SearchIntentInterpretation | undefined> {
  if (!input) return undefined
  if (!interpreter) return { state: 'not_configured', intent: input.fallbackIntent }
  try {
    return await interpreter.interpretWithState(input)
  } catch {
    return { state: 'fallback_invalid', intent: input.fallbackIntent }
  }
}

function buildTradeReport(
  request: NormalizedRequest,
  completions: readonly ProviderCompletion[],
  tradeNormalizer: BuyerDiscoveryTradeNormalizationPort | undefined,
  derivePurchaseTimingSignals: boolean,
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
  const purchaseTimingSignals = derivePurchaseTimingSignals
    ? buyerTimelines.map((current) => deriveTradePurchaseTimingSignals({
      current,
      policy: DEFAULT_TRADE_PURCHASE_TIMING_POLICY,
    }))
    : []

  return {
    status: 'NORMALIZED_NON_DURABLE',
    rawEvidence,
    shipments,
    buyerTimelines,
    purchaseTimingSignals,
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
  const rawRows = providerResponseRows(completion.request.providerId, completion.result.payload)
  if (completion.request.providerId === 'importyeti') {
    const prepared = prepareImportYetiCandidateCompanies(common)
    return ensureProviderResponseEvidence(request, completion, {
      providerId: 'importyeti',
      providerRequestId: completion.request.providerRequestId,
      prepared,
      rawRowCount: rawRows.length,
      rejectedRowCount: rawRows.filter((row) =>
        prepareImportYetiCandidateCompanies({ ...common, payload: row }).candidateDrafts.length === 0).length,
      orchestrationWarnings: [],
    })
  }
  if (completion.request.providerId === 'apollo_organizations') {
    const prepared = prepareApolloOrganizations(common)
    return ensureProviderResponseEvidence(request, completion, {
      providerId: 'apollo_organizations', providerRequestId: completion.request.providerRequestId,
      prepared,
      rawRowCount: rawRows.length,
      rejectedRowCount: rawRows.filter((row) =>
        prepareApolloOrganizations({ ...common, payload: { organizations: [row] } }).candidateDrafts.length === 0).length,
      orchestrationWarnings: [],
    })
  }
  const prepared = prepareOutscraperCanonicalCandidates(common)
  return ensureProviderResponseEvidence(request, completion, {
    providerId: 'outscraper',
    providerRequestId: completion.request.providerRequestId,
    prepared,
    rawRowCount: rawRows.length,
    rejectedRowCount: rawRows.filter((row) =>
      prepareOutscraperCanonicalCandidates({ ...common, payload: row }).candidateDrafts.length === 0).length,
    orchestrationWarnings: [],
  })
}

function providerResponseRows(providerId: BuyerDiscoveryProviderId, payload: unknown): unknown[] {
  if (providerId === 'apollo_organizations') {
    return isProviderRecord(payload) && Array.isArray(payload.organizations) ? payload.organizations : []
  }
  if (Array.isArray(payload)) {
    return providerId === 'outscraper'
      ? flattenOutscraperRows(payload)
      : payload
  }
  if (!isProviderRecord(payload)) return []
  const keys = providerId === 'outscraper'
    ? ['data', 'results', 'records'] as const
    : ['companies', 'shipments', 'results', 'data', 'records'] as const
  for (const key of keys) {
    if (Array.isArray(payload[key])) {
      return providerId === 'outscraper'
        ? flattenOutscraperRows(payload[key])
        : payload[key]
    }
  }
  return [payload]
}

function flattenOutscraperRows(items: readonly unknown[]): unknown[] {
  return items.flatMap((item) => Array.isArray(item) || isProviderRecord(item)
    ? providerResponseRows('outscraper', item)
    : [item])
}

function isProviderRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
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

type NormalizedRequest = Omit<
  BuyerDiscoveryShadowRequest,
  'signal' | 'providerRequests' | 'intentV2' | 'providerPackagesV2'
> & { providerRequests: readonly BuyerDiscoveryProviderRequest[] }

function normalizeRequest(
  input: BuyerDiscoveryShadowRequest,
  providers: ReadonlyMap<BuyerDiscoveryProviderId, BuyerDiscoveryProviderPort>,
): NormalizedRequest {
  const tenantId = input.tenantId.trim()
  const searchJobId = input.searchJobId?.trim()
  const requestFingerprint = input.requestFingerprint?.trim()
  const legacySearchJobId = input.legacySearchJobId?.trim()
  if (!tenantId || !isTimestamp(input.startedAt) || !isTimestamp(input.completedAt)
    || Date.parse(input.completedAt) < Date.parse(input.startedAt)
    || !input.productProfile.version.trim() || !isFingerprint(input.productProfile.fingerprint)
    || !input.searchStrategy.version.trim() || !isFingerprint(input.searchStrategy.fingerprint)
    || (input.scoreComparisonModel !== undefined && (
      !input.scoreComparisonModel.model.trim() || !input.scoreComparisonModel.version.trim()
      || !isFingerprint(input.scoreComparisonModel.fingerprint)
    ))
    || (input.tradeTimeline !== undefined && (
      !Number.isInteger(input.tradeTimeline.additionWindowDays) || input.tradeTimeline.additionWindowDays <= 0
      || !Number.isInteger(input.tradeTimeline.inactivityThresholdDays) || input.tradeTimeline.inactivityThresholdDays <= 0
    )) || (input.legacySearchJobId !== undefined && !legacySearchJobId)
    || (searchJobId !== undefined && legacySearchJobId !== undefined && searchJobId !== legacySearchJobId)
    || ((input.searchJobId === undefined) !== (input.requestFingerprint === undefined))
    || (input.searchJobId !== undefined && (!searchJobId || (!isUuid(searchJobId) && !isLegacySearchJobId(searchJobId))))
    || (input.requestFingerprint !== undefined && (!requestFingerprint || !isFingerprint(requestFingerprint)))) {
    throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
  }

  const providerRequestInput = resolveProviderRequests(input)
  if (providerRequestInput.length === 0 || providerRequestInput.length > 100) {
    throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
  }
  const seen = new Set<string>()
  const providerRequests = providerRequestInput.map((request) => {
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
    ...(searchJobId ? { searchJobId } : {}),
    ...(requestFingerprint ? { requestFingerprint } : {}),
    ...(legacySearchJobId ? { legacySearchJobId } : {}),
    startedAt: input.startedAt,
    completedAt: input.completedAt,
    productProfile: { version: input.productProfile.version.trim(), fingerprint: input.productProfile.fingerprint },
    searchStrategy: { version: input.searchStrategy.version.trim(), fingerprint: input.searchStrategy.fingerprint },
    ...(input.scoreComparisonModel ? { scoreComparisonModel: {
      model: input.scoreComparisonModel.model.trim(),
      version: input.scoreComparisonModel.version.trim(),
      fingerprint: input.scoreComparisonModel.fingerprint,
    } } : {}),
    providerRequests,
    ...(input.tradeTimeline ? { tradeTimeline: { ...input.tradeTimeline } } : {}),
  }
}

function isLegacySearchJobId(value: string): boolean {
  return /^search-job-[a-z0-9]+$/.test(value)
}

function resolveProviderRequests(input: BuyerDiscoveryShadowRequest): readonly BuyerDiscoveryProviderRequest[] {
  const hasIntent = input.intentV2 !== undefined
  const hasPackages = input.providerPackagesV2 !== undefined
  if (!hasIntent && !hasPackages) {
    if (!input.providerRequests) throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    return input.providerRequests
  }
  if (!hasIntent || !hasPackages || input.providerRequests !== undefined) {
    throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
  }

  const parsed = providerQueryPlanV2Schema.safeParse({
    intent: input.intentV2,
    packages: input.providerPackagesV2,
  })
  if (!parsed.success || parsed.data.packages.length === 0) {
    throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
  }
  const intent = parsed.data.intent
  const packages = parsed.data.packages
  let compiledPackages: ProviderQueryPackageV2[]
  try {
    compiledPackages = compileBuyerCohortProviderPlan(intent, DEFAULT_BUYER_COHORT_PROVIDER_BUDGET)
  } catch {
    throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
  }
  const expectedPackages = new Map(compiledPackages.map((item) => [
    `${item.providerId}\u0000${item.variantKey}`,
    item,
  ]))
  const fingerprints = new Set<string>()
  const mappedRequestKeys = new Set<string>()
  const providerUsage = new Map<BuyerDiscoveryProviderId, { calls: number; credits: number }>()

  for (const queryPackage of packages) {
    if (!isSupportedPackageProvider(queryPackage.providerId)
      || queryPackage.requestFingerprint !== fingerprintProviderQueryPackage(queryPackage)
      || fingerprints.has(queryPackage.requestFingerprint)) {
      throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    }
    fingerprints.add(queryPackage.requestFingerprint)
    const providerPackage = queryPackage as ProviderQueryPackageV2 & { providerId: BuyerDiscoveryProviderId }
    const mappedRequestKey = canonicalJson({
      providerId: providerPackage.providerId,
      request: projectProviderPackageRequest(providerPackage),
    })
    if (mappedRequestKeys.has(mappedRequestKey)) throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    mappedRequestKeys.add(mappedRequestKey)
    const expected = expectedPackages.get(`${queryPackage.providerId}\u0000${queryPackage.variantKey}`)
    if (!expected || canonicalJson(expected) !== canonicalJson(queryPackage)) {
      throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    }
    const usage = providerUsage.get(queryPackage.providerId) ?? { calls: 0, credits: 0 }
    usage.calls += queryPackage.estimatedCalls
    usage.credits += queryPackage.estimatedCredits
    providerUsage.set(queryPackage.providerId, usage)
  }
  for (const [providerId, usage] of providerUsage) {
    const limit = DEFAULT_BUYER_COHORT_PROVIDER_BUDGET.providers[providerId]
    if (usage.calls > limit.maxCalls || usage.credits > limit.maxCredits) {
      throw new BuyerDiscoveryShadowError('INVALID_REQUEST')
    }
  }

  const providerRequests = packages.map((queryPackage) => ({
    providerId: queryPackage.providerId as BuyerDiscoveryProviderId,
    providerRequestId: `v2:${queryPackage.providerId}:${queryPackage.variantKey}`,
    variantKey: queryPackage.variantKey,
    requestFingerprint: queryPackage.requestFingerprint,
    requestedAt: input.startedAt,
    sourceConfidence: providerSourceConfidence(queryPackage.providerId as BuyerDiscoveryProviderId),
    request: projectProviderPackageRequest(queryPackage as ProviderQueryPackageV2 & {
      providerId: BuyerDiscoveryProviderId
    }),
  }))
  assertV2ProviderPreflight(input, providerRequests)
  return providerRequests
}

function isSupportedPackageProvider(providerId: ProviderQueryPackageV2['providerId']): providerId is BuyerDiscoveryProviderId {
  return providerId === 'importyeti' || providerId === 'outscraper' || providerId === 'apollo_organizations'
}

function providerSourceConfidence(providerId: BuyerDiscoveryProviderId): number {
  if (providerId === 'importyeti') return 0.82
  if (providerId === 'outscraper') return 0.78
  return 0.75
}

function assertV2ProviderPreflight(
  input: BuyerDiscoveryShadowRequest,
  providerRequests: readonly BuyerDiscoveryProviderRequest[],
): void {
  for (const providerRequest of providerRequests) {
    if (providerRequest.providerId === 'outscraper' && input.discoveryRequestId !== undefined
      && !isUuid(input.discoveryRequestId) && !isLegacySearchJobId(input.discoveryRequestId)) {
      throw new BuyerDiscoveryShadowError('INVALID_REQUEST', providerRequest.providerId, providerRequest.providerRequestId)
    }
    if (!isMappedProviderRequestValid(providerRequest)) {
      throw new BuyerDiscoveryShadowError('INVALID_REQUEST', providerRequest.providerId, providerRequest.providerRequestId)
    }
  }
}

function isMappedProviderRequestValid(providerRequest: BuyerDiscoveryProviderRequest): boolean {
  if (!isPlainRecord(providerRequest.request)) return false
  const request = providerRequest.request
  if (providerRequest.providerId === 'importyeti') {
    return typeof request.product_description === 'string' && Boolean(request.product_description.trim())
      && request.page_size === 25 && request.offset === 0
  }
  if (providerRequest.providerId === 'outscraper') {
    return typeof request.query === 'string' && Boolean(request.query.trim()) && request.limit === 25
      && (request.region === undefined || (typeof request.region === 'string' && Boolean(request.region.trim())))
  }
  return Array.isArray(request.q_organization_keyword_tags)
    && request.q_organization_keyword_tags.length > 0
    && request.q_organization_keyword_tags.every((item) => typeof item === 'string' && Boolean(item.trim()))
    && request.page === 1 && request.per_page === 25
    && (request.organization_locations === undefined || (
      Array.isArray(request.organization_locations)
      && request.organization_locations.every((item) => typeof item === 'string' && Boolean(item.trim()))
    ))
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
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
