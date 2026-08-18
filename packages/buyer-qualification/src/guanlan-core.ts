import { createHash } from 'node:crypto'

import {
  guanlanSkillInputSchema,
  guanlanSkillResultSchema,
  guanlanTargetMarketBriefVersionSchema,
  buyerSearchStrategyVersionSchema,
  GUANLAN_SKILL_IDS,
  type GuanlanResearchObservation,
  type GuanlanSkillInput,
  type GuanlanSkillResult,
  type AgentEvidenceRef,
  computeAgentCanonicalFingerprint,
  sanitizeAgentErrorMessage,
} from '@aivoya/contracts'
import type { MarketBrief, BuyerSearchStrategy } from '@aivoya/contracts'

import {
  createBuyerSearchStrategy,
  createMarketBrief,
  createMarketSignalChangeProposal,
  type BuyerSearchStrategyDraft,
  type MarketBriefDraft,
  type QueryFamilyDraft,
  type EvidenceAwareStatementDraft,
  type MarketSearchEvidenceDescriptor,
} from './market-search-strategy.js'
import type { ProductQualificationProfile } from './product-qualification-profile.js'
import { evaluateCountryExclusions } from './country-identity.js'

type InputPayload = GuanlanSkillInput
type InputWithProfile = InputPayload & {
  profile: ProductQualificationProfile
  // Explicit caller-supplied market-brief output version (research only). The
  // core never hard-codes or derives it; anything else fails closed.
  targetMarketBriefVersion?: string
  // Explicit caller-supplied strategy output version (design only). It is
  // validated as a raw, opaque identity and never derived from clock or
  // runtime state.
  targetBuyerSearchStrategyVersion?: string
}
export type GuanlanCoreInput = InputWithProfile
type IndexedEvidence = MarketSearchEvidenceDescriptor & { agentRef: AgentEvidenceRef }

// Obvious intermediary buyer types a search plan excludes unless the product
// profile explicitly targets them as preferred or acceptable buyers.
const OBVIOUS_INTERMEDIARY_TYPES = ['TRADER', 'PLATFORM', 'LOGISTICS'] as const

export function prepareGuanlanSkill(input: GuanlanCoreInput): GuanlanSkillResult {
  try {
    const { profile, ...runtimeInput } = input as InputWithProfile
    // The research-only output version takes part in Skill discrimination: it
    // is never silently stripped before the Skill is known, so
    // design-buyer-search and monitor-market-signals keep rejecting it at the
    // strict boundary.
    const inputSkillId = (runtimeInput as { skillId?: unknown }).skillId
    if (inputSkillId !== 'guanlan/research-target-market' && 'targetMarketBriefVersion' in runtimeInput) {
      throw new Error('GUANLAN_INPUT_INVALID:targetMarketBriefVersion is only accepted for guanlan/research-target-market')
    }
    if (inputSkillId !== 'guanlan/design-buyer-search' && 'targetBuyerSearchStrategyVersion' in runtimeInput) {
      throw new Error('GUANLAN_INPUT_INVALID:targetBuyerSearchStrategyVersion is only accepted for guanlan/design-buyer-search')
    }
    // The profile payload is deliberately supplied by the caller and is never
    // synthesized from prose. Runtime metadata is validated separately so the
    // contract remains provider-neutral and serializable.
    const { targetMarketBriefVersion, targetBuyerSearchStrategyVersion, ...skillInput } = runtimeInput
    const parsed = guanlanSkillInputSchema.parse(skillInput)
    assertProfileBinding(profile, parsed)
    const evidence = indexEvidence(parsed.evidenceRefs, parsed.marketEvidence)
    if (parsed.skillId === 'guanlan/research-target-market') {
      const briefVersion = guanlanTargetMarketBriefVersionSchema.parse(targetMarketBriefVersion)
      return research(parsed, profile, evidence, briefVersion)
    }
    if (parsed.skillId === 'guanlan/design-buyer-search') {
      const strategyVersion = buyerSearchStrategyVersionSchema.parse(targetBuyerSearchStrategyVersion)
      return design(parsed, profile, evidence, strategyVersion)
    }
    return monitor(parsed, profile, evidence)
  } catch (error) {
    const requestedSkillId = (input as { skillId?: unknown }).skillId
    const skillId = typeof requestedSkillId === 'string' && GUANLAN_SKILL_IDS.includes(requestedSkillId as (typeof GUANLAN_SKILL_IDS)[number])
      ? requestedSkillId as GuanlanSkillResult['skillId']
      : 'guanlan/research-target-market'
    return failed(skillId, 'GUANLAN_INPUT_INVALID', sanitizeError(error))
  }
}

function research(
  input: Extract<InputPayload, { skillId: 'guanlan/research-target-market' }>,
  profile: ProductQualificationProfile,
  evidence: Map<string, IndexedEvidence>,
  briefVersion: string,
): GuanlanSkillResult {
  const countryScope = evaluateCountryExclusions(
    input.targetGeographies,
    [...(profile.markets.excludedCountries.value ?? []), ...(profile.disqualifiers.unsupportedMarkets.value ?? [])],
  )
  if (countryScope.status === 'unknown') {
    return stopped(input.skillId, 'COUNTRY_IDENTITY_UNRESOLVED', [`cannot determine country identity for: ${countryScope.values.join(', ')}`])
  }
  if (countryScope.status === 'excluded') {
    return stopped(input.skillId, 'EXCLUDED_GEOGRAPHY', ['target geography is excluded by the product profile'])
  }
  const stale = staleEvidence(evidence, input.asOf)
  if (stale.size > 0) return stopped(input.skillId, stale.size === evidence.size ? 'ALL_EVIDENCE_STALE' : 'MARKET_EVIDENCE_STALE', ['supplied market evidence is stale for the requested research'])
  if (input.observations.some((item) => (item.capturedAt !== undefined && Date.parse(item.capturedAt) > Date.parse(input.asOf)) || (item.observedAt !== undefined && Date.parse(item.observedAt) > Date.parse(input.asOf)) || (item.expiresAt !== undefined && Date.parse(item.expiresAt) <= Date.parse(input.asOf)))) {
    return stopped(input.skillId, 'OBSERVATION_EVIDENCE_INVALID', ['research observations are future-dated or expired for the requested asOf'])
  }
  const contradiction = input.observations.find((item) => item.state === 'CONTRADICTED' && ['buyer_archetype', 'application', 'demand_pattern'].includes(item.kind))
  if (contradiction) return review(input.skillId, 'market_brief_review', ['material market observation is contradicted and requires adjudication'], evidenceRefs(evidence))
  const draft = buildBriefDraft(input, profile, stale)
  const brief = createMarketBrief({
    profile, evidence: [...evidence.values()], asOf: input.asOf,
    version: briefVersion, freshness: freshnessFor(input.asOf, evidence), draft,
  })
  return result('guanlan/research-target-market', 'completed', { kind: 'market_brief', brief }, evidenceRefs(evidence), ['guanlan/design-buyer-search'])
}

function design(
  input: Extract<InputPayload, { skillId: 'guanlan/design-buyer-search' }>,
  profile: ProductQualificationProfile,
  evidence: Map<string, IndexedEvidence>,
  strategyVersion: string,
): GuanlanSkillResult {
  const stale = staleEvidence(evidence, input.asOf)
  if (stale.size > 0) return stopped(input.skillId, 'MARKET_EVIDENCE_STALE', ['market evidence is stale for strategy compilation'])
  if (input.policy.maxResults > 100_000 || input.policy.maxProviderCalls > 10_000 || input.policy.maxCredits > 1_000_000) {
    return stopped(input.skillId, 'SEARCH_BUDGET_EXCEEDED', ['search policy exceeds the bounded execution budget'])
  }
  const brief = input.marketBrief
  if (brief.tenantId !== input.tenantId || brief.productId !== input.productId) throw new Error('GUANLAN_MARKET_BRIEF_TENANT_OR_PRODUCT_MISMATCH')
  const terms = [...brief.vocabulary.exactTerms, ...brief.vocabulary.synonyms]
  const queryTerms = terms.length > 0 ? terms : profile.identity.aliases.value ?? [profile.identity.canonicalName.value ?? '']
  // The plan must not target markets the product profile excludes; a target
  // definition broader than the manual stops compilation.
  const profileExcludedMarkets = [...(profile.markets.excludedCountries.value ?? []), ...(profile.disqualifiers.unsupportedMarkets.value ?? [])]
  const profileScope = evaluateCountryExclusions(brief.targetGeographies, profileExcludedMarkets)
  if (profileScope.status === 'unknown') {
    return stopped(input.skillId, 'COUNTRY_IDENTITY_UNRESOLVED', [`cannot determine country identity for: ${profileScope.values.join(', ')}`])
  }
  if (profileScope.status === 'excluded') {
    return stopped(input.skillId, 'SEARCH_SCOPE_EXCEEDS_PROFILE', ['search plan targets geographies the product profile excludes'])
  }
  const briefScope = evaluateCountryExclusions(brief.targetGeographies, brief.excludedGeographies)
  if (briefScope.status === 'unknown') {
    return stopped(input.skillId, 'COUNTRY_IDENTITY_UNRESOLVED', [`cannot determine country identity for: ${briefScope.values.join(', ')}`])
  }
  if (briefScope.status === 'excluded') {
    return stopped(input.skillId, 'SEARCH_SCOPE_CONTRADICTORY', ['search plan targets and excludes the same geography'])
  }
  // Obvious intermediaries (traders, platforms, logistics providers) are
  // excluded unless the profile explicitly targets them, alongside every
  // buyer type the manual already excludes. A plan that ends up excluding no
  // intermediary at all is stopped.
  const targetedTypes = new Set([...(profile.buyerTargeting.preferredArchetypes.value ?? []), ...(profile.buyerTargeting.acceptableArchetypes.value ?? [])].map(normalizeBuyerType))
  const excludedIntermediaries = [...new Set([
    ...(profile.buyerTargeting.excludedArchetypes.value ?? []).map(normalizeBuyerType),
    ...(profile.disqualifiers.incompatibleBuyerTypes.value ?? []).map(normalizeBuyerType),
    ...OBVIOUS_INTERMEDIARY_TYPES.filter((type) => !targetedTypes.has(type)),
  ])].sort(compareStable)
  if (excludedIntermediaries.length === 0) {
    return stopped(input.skillId, 'INTERMEDIARY_EXCLUSION_MISSING', ['search plan excludes no obvious intermediaries'])
  }
  if (queryTerms.length === 0 || brief.exclusionRules.length === 0 && brief.excludedGeographies.length === 0) {
    return review(input.skillId, 'strategy_review', ['search plan is ambiguous or lacks exclusion controls'], evidenceRefs(evidence))
  }
  // Trade-record discovery and public business registry discovery stay
  // separate query groups so downstream agreement and conflicts between the
  // two source classes remain visible. The trade-record group needs an HS
  // code; without one the plan cannot be compiled and goes to review.
  const hsCodes = brief.vocabulary.hsCodes.length > 0 ? brief.vocabulary.hsCodes : (profile.identity.hsCodes.value ?? [])
  if (hsCodes.length === 0) {
    return review(input.skillId, 'strategy_review', ['no HS code is available for trade-record discovery'], evidenceRefs(evidence))
  }
  const queryFamilies: QueryFamilyDraft[] = [
    { type: 'HS_CODE', terms: [...hsCodes], geographyCodes: brief.targetGeographies, discoverySource: 'TRADE_RECORD' },
    { type: 'EXACT', terms: queryTerms, geographyCodes: brief.targetGeographies, discoverySource: 'PUBLIC_REGISTRY' },
    ...brief.vocabulary.localLanguageTerms.map((entry) => ({ type: 'EXACT' as const, terms: entry.terms, geographyCodes: brief.targetGeographies, language: entry.language, discoverySource: 'PUBLIC_REGISTRY' as const })),
  ]
  // Negative terms narrow retrieval before broadening: the brief's negative
  // list and its inapplicable (excluded) markets both become `not:` keywords.
  const negativeRules = [...brief.negativeTerms, ...brief.excludedGeographies].map((value) => `not:${value}`)
  // Deduplication is caller-selectable; DOMAIN-only selection gains the
  // NORMALIZED_NAME_COUNTRY fallback so companies without a domain still dedupe.
  const requestedDedupKeys = input.policy.deduplicationKeys?.length ? [...input.policy.deduplicationKeys] : ['DOMAIN' as const]
  const deduplicationKeys = requestedDedupKeys.includes('DOMAIN') && !requestedDedupKeys.includes('NORMALIZED_NAME_COUNTRY')
    ? [...requestedDedupKeys, 'NORMALIZED_NAME_COUNTRY' as const]
    : requestedDedupKeys
  const draft: BuyerSearchStrategyDraft = {
    queryFamilies,
    inclusionRules: brief.inclusionRules,
    exclusionRules: [
      ...brief.exclusionRules,
      ...brief.excludedGeographies.map((geo) => `exclude:${geo}`),
      ...negativeRules,
      ...excludedIntermediaries.map((type) => `exclude-buyer-type:${type}`),
    ],
    executionMode: 'EXECUTABLE',
    evidenceRequirements: {
      requiredTypes: input.policy.requiredEvidenceTypes?.length
        ? input.policy.requiredEvidenceTypes
        : [...new Set([...evidence.values()].filter((item) => brief.evidenceRefs.includes(item.id)).map((item) => item.evidenceType).filter((value): value is string => Boolean(value)))],
      minimumEvidenceRefs: input.policy.minimumEvidenceRefs && input.policy.minimumEvidenceRefs > 0 ? input.policy.minimumEvidenceRefs : 1,
      freshnessWindowDays: input.policy.freshnessWindowDays,
    },
    assumptions: brief.assumptions.map((item) => ({ ...item, reason: item.reason ?? 'market brief assumption' })),
    evidenceRefs: brief.evidenceRefs,
    budgets: { maxResults: input.policy.maxResults, maxProviderCalls: input.policy.maxProviderCalls, maxCredits: input.policy.maxCredits },
    deduplicationKeys,
    requiredCapabilities: ['STRUCTURED_EXCLUSIONS', 'SOURCE_SEPARATED_QUERIES', 'SELECTABLE_DEDUPLICATION'],
  }
  const strategy = createBuyerSearchStrategy({ profile, marketBrief: brief, evidence: [...evidence.values()], asOf: input.asOf, version: strategyVersion, freshness: freshnessFor(input.asOf, evidence, input.policy.freshnessWindowDays), draft })
  return result('guanlan/design-buyer-search', 'completed', { kind: 'strategy', strategy }, evidenceRefs(evidence), ['lieying/discover-buyers'])
}

function monitor(
  input: Extract<InputPayload, { skillId: 'guanlan/monitor-market-signals' }>,
  profile: ProductQualificationProfile,
  evidence: Map<string, IndexedEvidence>,
): GuanlanSkillResult {
  if (!isBoundArtifact(input.marketBrief, profile) || !isBoundArtifact(input.strategy, profile)) {
    return stopped(input.skillId, 'TENANT_OR_PRODUCT_MISMATCH', ['market artifacts do not belong to the requested tenant, product, or profile'])
  }
  assertBoundArtifact(input.marketBrief, profile, 'GUANLAN_MARKET_BRIEF_BINDING_MISMATCH')
  assertBoundArtifact(input.strategy, profile, 'GUANLAN_STRATEGY_BINDING_MISMATCH')
  assertNativeFingerprint(input.marketBrief, 'GUANLAN_MARKET_BRIEF_FINGERPRINT_MISMATCH')
  assertNativeFingerprint(input.strategy, 'GUANLAN_STRATEGY_FINGERPRINT_MISMATCH')
  if (input.strategy.marketBriefVersion !== input.marketBrief.version || input.strategy.marketBriefFingerprint !== input.marketBrief.fingerprint) {
    throw new Error('GUANLAN_STRATEGY_BRIEF_LINEAGE_MISMATCH')
  }
  const stale = staleEvidence(evidence, input.asOf)
  if (evidence.size === 0) return stopped(input.skillId, 'NO_SUPPORTING_EVIDENCE', ['no evidence supports the current signal assessment'])
  if (stale.size > 0 || input.signals.some((signal) => signal.state === 'STALE' || signal.state === 'CONTRADICTED' || Date.parse(signal.observedAt) > Date.parse(input.asOf) || (signal.expiresAt !== undefined && Date.parse(signal.expiresAt) <= Date.parse(input.asOf)))) {
    return stopped(input.skillId, 'SIGNAL_EVIDENCE_INVALID', ['signals are stale, contradicted, or future-dated'])
  }
  const material = [...input.signals]
    .sort((a, b) => compareStable(a.id, b.id) || compareStable(a.signalType, b.signalType) || compareStable(a.observedAt, b.observedAt))
    .filter((signal) => Math.abs(signal.score - signal.baselineScore) >= input.materialityPolicy.minimumScore)
  if (material.length === 0) {
    return result('guanlan/monitor-market-signals', 'completed', { kind: 'no_material_change', proposal: null }, evidenceRefs(evidence), [])
  }
  const comparisons = material.map((signal) => ({ signal, assumption: findComparableAssumption(input.strategy, signal.statement) }))
  if (comparisons.some((comparison) => comparison.assumption === undefined)) {
    return stopped(input.skillId, 'ASSUMPTION_BASELINE_UNAVAILABLE', ['a material signal cannot be uniquely compared with an active strategy assumption'])
  }
  const changed = comparisons.filter(({ signal, assumption }) => assumption !== undefined && (assumption.state !== signal.state || assumption.statement !== signal.statement))
  if (changed.length === 0) {
    return result('guanlan/monitor-market-signals', 'completed', { kind: 'no_material_change', proposal: null }, evidenceRefs(evidence), [])
  }
  const first = changed[0] as (typeof changed)[number] & { assumption: NonNullable<(typeof changed)[number]['assumption']> }
  const proposal = createMarketSignalChangeProposal({
    profile, marketBrief: input.marketBrief, strategy: input.strategy, evidence: [...evidence.values()],
    proposalId: `proposal-${sha256(`${input.tenantId}:${input.productId}:${first.signal.id}:${first.signal.observedAt}`).slice(0, 24)}`,
    observedAt: first.signal.observedAt,
    changedAssumption: { before: first.assumption.state, after: first.signal.state, statement: first.signal.statement },
    affectedArtifacts: [input.marketBrief.version, input.strategy.version], evidenceRefs: first.signal.evidenceRefs,
    uncertainty: 'Materiality threshold crossed; human review is required.', recommendedAction: 'Review market brief and search strategy.',
  })
  return result('guanlan/monitor-market-signals', 'needs_review', { kind: 'market_signal_change_proposal', proposal }, evidenceRefs(evidence), ['guanlan/design-buyer-search', 'fupan/propose-recalibration'])
}

function findComparableAssumption(strategy: BuyerSearchStrategy, signalStatement: string): BuyerSearchStrategy['assumptions'][number] | undefined {
  const exact = strategy.assumptions.filter((assumption) => assumption.statement === signalStatement)
  if (exact.length === 1) return exact[0]
  if (exact.length === 0 && strategy.assumptions.length === 1) return strategy.assumptions[0]
  return undefined
}

function buildBriefDraft(input: Extract<InputPayload, { skillId: 'guanlan/research-target-market' }>, profile: ProductQualificationProfile, stale: Set<string>): MarketBriefDraft {
  const by = (kind: GuanlanResearchObservation['kind']) => input.observations.filter((item) => item.kind === kind).sort((left, right) => compareStable(left.id, right.id))
  const values = (kind: GuanlanResearchObservation['kind']) => [...new Set(by(kind).flatMap((item) => item.values))].sort(compareStable)
  const hypotheses = (kind: 'timing_hypothesis' | 'constraint') => by(kind).map((item) => ({ state: staleRefs(item, stale) ? 'STALE' as const : item.state, reason: item.reason, evidenceRefs: [...new Set(item.evidenceRefs)].sort(compareStable) }))
  const statements = (kind: 'demand_pattern' | 'disqualifier'): EvidenceAwareStatementDraft[] => by(kind).map((item) => ({ state: staleRefs(item, stale) ? 'STALE' as const : item.state, statement: item.values.join(', ') || item.reason, reason: String(item.reason ?? 'supplied market observation'), evidenceRefs: [...new Set(item.evidenceRefs)].sort(compareStable) }))
  const vocabulary = by('vocabulary')
  return {
    targetGeographies: [...new Set(input.targetGeographies)].sort(compareStable), excludedGeographies: [...new Set(input.excludedGeographies)].sort(compareStable),
    buyerArchetypes: values('buyer_archetype'), applications: values('application'), demandPatterns: values('demand_pattern'),
    vocabulary: {
      exactTerms: vocabulary.flatMap((item) => item.values).sort(compareStable), synonyms: [],
      localLanguageTerms: vocabulary.filter((item) => item.language).map((item) => ({ language: item.language as string, terms: item.values })),
      hsCodes: [...new Set(vocabulary.flatMap((item) => item.hsCodes ?? []))].sort(compareStable),
    },
    negativeTerms: [], disqualifiers: values('disqualifier'), timingHypotheses: hypotheses('timing_hypothesis'), constraints: hypotheses('constraint'),
    assumptions: statements('demand_pattern'), inclusionRules: ['buyer matches the supplied product profile'], exclusionRules: [...new Set(input.excludedGeographies.map((geo) => `exclude:${geo}`))],
  }
}

function staleRefs(item: GuanlanResearchObservation, stale: Set<string>): boolean { return item.evidenceRefs.some((ref) => stale.has(ref)) }

function assertProfileBinding(profile: ProductQualificationProfile, input: { tenantId: string; productId: string; profileVersion: string; profileFingerprint: string }): void {
  if (profile.tenantId !== input.tenantId || profile.productId !== input.productId || profile.profileVersion !== input.profileVersion || profile.profileFingerprint !== input.profileFingerprint) throw new Error('GUANLAN_PROFILE_BINDING_MISMATCH')
}

function assertBoundArtifact(artifact: MarketBrief | BuyerSearchStrategy, profile: ProductQualificationProfile, code: string): void {
  if (!isBoundArtifact(artifact, profile)) throw new Error(code)
}

function isBoundArtifact(artifact: MarketBrief | BuyerSearchStrategy, profile: ProductQualificationProfile): boolean {
  return artifact.tenantId === profile.tenantId && artifact.productId === profile.productId && artifact.productProfileVersion === profile.profileVersion && artifact.productProfileFingerprint === profile.profileFingerprint
}

function assertNativeFingerprint(artifact: MarketBrief | BuyerSearchStrategy, code: string): void {
  const { fingerprint, ...content } = artifact
  if (computeAgentCanonicalFingerprint(content) !== fingerprint) throw new Error(code)
}

function indexEvidence(items: AgentEvidenceRef[], metadata: Array<{ id: string; evidenceType: string }>): Map<string, IndexedEvidence> {
  const map = new Map<string, IndexedEvidence>()
  const metadataById = new Map(metadata.map((entry) => [entry.id, entry.evidenceType]))
  for (const ref of items) {
    if (map.has(ref.id)) throw new Error('GUANLAN_EVIDENCE_DUPLICATE')
    const referenceKind = ref.referenceKind === 'knowledge_evidence' ? 'KNOWLEDGE_EVIDENCE' : ref.referenceKind === 'canonical_external' ? 'CANONICAL_EXTERNAL' : ref.referenceKind === 'legacy_scoped' ? 'LEGACY_SCOPED' : undefined
    if (!referenceKind) throw new Error(`GUANLAN_EVIDENCE_KIND_UNSUPPORTED:${ref.id}`)
    const evidenceType = metadataById.get(ref.id)
    map.set(ref.id, {
      id: ref.id, tenantId: ref.tenantId, referenceKind,
      ...(evidenceType ? { evidenceType } : {}), capturedAt: ref.capturedAt,
      ...(ref.observedAt ? { observedAt: ref.observedAt } : {}),
      ...(ref.expiresAt ? { expiresAt: ref.expiresAt } : {}),
      agentRef: ref,
    })
  }
  return map
}

function staleEvidence(evidence: Map<string, IndexedEvidence>, asOf: string): Set<string> {
  const at = Date.parse(asOf)
  const stale = new Set<string>()
  for (const item of evidence.values()) {
    const captured = item.capturedAt ? Date.parse(item.capturedAt) : NaN
    const observed = item.observedAt ? Date.parse(item.observedAt) : NaN
    const expires = item.expiresAt ? Date.parse(item.expiresAt) : NaN
    if (!Number.isFinite(captured) || captured > at || Number.isFinite(observed) && observed > at || Number.isFinite(expires) && expires <= at) stale.add(item.id)
  }
  return stale
}

function freshnessFor(asOf: string, evidence: Map<string, IndexedEvidence>, maxAgeDays = 3_650) {
  const captured = [...evidence.values()].map((item) => item.capturedAt).filter((value): value is string => Boolean(value)).sort(compareStable)[0] ?? asOf
  return { capturedAt: captured, maxAgeDays }
}

function evidenceRefs(evidence: Map<string, IndexedEvidence>): AgentEvidenceRef[] {
  return [...evidence.values()].sort((a, b) => compareStable(a.id, b.id)).map((item) => item.agentRef)
}

function compareStable(left: string, right: string): number {
  const length = Math.min(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const difference = left.charCodeAt(index) - right.charCodeAt(index)
    if (difference !== 0) return difference
  }
  return left.length - right.length
}

function normalizeBuyerType(value: string): string {
  return value.trim().toUpperCase()
}

const GUANLAN_TELEMETRY = {
  durationMs: 0,
  toolCalls: 0,
  modelVersion: 'guanlan-deterministic/1',
  promptVersion: 'none/1',
} as const

function result(skillId: GuanlanSkillResult['skillId'], status: GuanlanSkillResult['status'], data: GuanlanSkillResult['data'], refs: AgentEvidenceRef[], nextHandoffs: GuanlanSkillResult['nextHandoffs']): GuanlanSkillResult {
  return guanlanSkillResultSchema.parse({ skillId, status, data, evidenceRefs: refs, telemetry: GUANLAN_TELEMETRY, nextHandoffs })
}

function review(skillId: GuanlanSkillResult['skillId'], kind: 'market_brief_review' | 'strategy_review', reasons: string[], refs: AgentEvidenceRef[]): GuanlanSkillResult {
  return guanlanSkillResultSchema.parse({ skillId, status: 'needs_review', data: { kind, reasons }, evidenceRefs: refs, telemetry: GUANLAN_TELEMETRY, nextHandoffs: [] })
}

function stopped(skillId: GuanlanSkillResult['skillId'], reasonCode: string, reasons: string[]): GuanlanSkillResult { return guanlanSkillResultSchema.parse({ skillId, status: 'stopped', data: { kind: 'stopped', reasonCode, reasons }, evidenceRefs: [], telemetry: GUANLAN_TELEMETRY, nextHandoffs: [] }) }

function failed(skillId: GuanlanSkillResult['skillId'], code: string, message: string): GuanlanSkillResult { return guanlanSkillResultSchema.parse({ skillId, status: 'failed', data: { kind: 'failed', reasonCode: code }, evidenceRefs: [], telemetry: GUANLAN_TELEMETRY, nextHandoffs: [], error: { code, message, retryable: false } }) }

function sanitizeError(error: unknown): string {
  return sanitizeAgentErrorMessage(error instanceof Error ? error.message : 'invalid Guanlan input').slice(0, 2_000)
}
function sha256(value: string): string { return createHash('sha256').update(value, 'utf8').digest('hex') }
