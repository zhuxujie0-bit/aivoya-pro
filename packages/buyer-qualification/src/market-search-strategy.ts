import { createHash } from 'node:crypto'

import {
  buyerSearchStrategySchema,
  marketBriefSchema,
  marketSignalChangeProposalSchema,
  type BuyerSearchStrategy,
  type MarketBrief,
  type MarketSignalChangeProposal,
} from '@aivoya/contracts'

import type {
  ProductQualificationEvidenceDescriptor,
  ProductQualificationProfile,
  QualificationFact,
} from './product-qualification-profile.js'
import { createProductQualificationProfile } from './product-qualification-profile.js'

export interface MarketSearchEvidenceDescriptor extends ProductQualificationEvidenceDescriptor {
  evidenceType?: string
  capturedAt?: string
  observedAt?: string
  observedFrom?: string
  observedTo?: string
  expiresAt?: string
}

export interface MarketBriefDraft {
  targetGeographies: string[]
  excludedGeographies: string[]
  buyerArchetypes: string[]
  applications: string[]
  demandPatterns: string[]
  vocabulary: {
    exactTerms: string[]
    synonyms: string[]
    localLanguageTerms: Array<{ language: string; terms: string[] }>
    hsCodes: string[]
  }
  negativeTerms: string[]
  disqualifiers: string[]
  timingHypotheses: EvidenceAwareHypothesisDraft[]
  constraints: EvidenceAwareHypothesisDraft[]
  assumptions: EvidenceAwareStatementDraft[]
  inclusionRules: string[]
  exclusionRules: string[]
}

export interface BuyerSearchStrategyDraft {
  queryFamilies: QueryFamilyDraft[]
  inclusionRules: string[]
  exclusionRules: string[]
  executionMode: 'DRAFT' | 'EXECUTABLE'
  evidenceRequirements: {
    requiredTypes: string[]
    minimumEvidenceRefs: number
    freshnessWindowDays: number
  }
  assumptions: EvidenceAwareStatementDraft[]
  evidenceRefs: string[]
  budgets: { maxResults: number; maxProviderCalls: number; maxCredits: number }
  deduplicationKeys: Array<'CANONICAL_COMPANY_ID' | 'DOMAIN' | 'PROVIDER_ENTITY_ID' | 'NORMALIZED_NAME_COUNTRY'>
  requiredCapabilities?: Array<'STRUCTURED_EXCLUSIONS' | 'SOURCE_SEPARATED_QUERIES' | 'SELECTABLE_DEDUPLICATION'>
}

export interface QueryFamilyDraft {
  type: 'EXACT' | 'SYNONYM' | 'HS_CODE' | 'CATEGORY' | 'REGIONAL'
  terms: string[]
  geographyCodes: string[]
  language?: string
  discoverySource?: 'TRADE_RECORD' | 'PUBLIC_REGISTRY'
}

export interface EvidenceAwareHypothesisDraft {
  state: 'CONFIRMED' | 'UNKNOWN' | 'CONTRADICTED' | 'STALE'
  reason: string
  evidenceRefs: string[]
}

export interface EvidenceAwareStatementDraft extends EvidenceAwareHypothesisDraft {
  statement: string
}

export interface MarketBriefInput {
  profile: ProductQualificationProfile
  evidence: MarketSearchEvidenceDescriptor[]
  asOf: string
  version: string
  freshness: MarketBrief['freshness']
  draft: MarketBriefDraft
}

export interface BuyerSearchStrategyInput {
  profile: ProductQualificationProfile
  marketBrief: MarketBrief
  evidence: MarketSearchEvidenceDescriptor[]
  asOf: string
  version: string
  freshness: BuyerSearchStrategy['freshness']
  draft: BuyerSearchStrategyDraft
}

export interface MarketSignalChangeProposalInput {
  profile: ProductQualificationProfile
  marketBrief: MarketBrief
  strategy: BuyerSearchStrategy
  evidence: MarketSearchEvidenceDescriptor[]
  proposalId: string
  observedAt: string
  changedAssumption: MarketSignalChangeProposal['changedAssumption']
  affectedArtifacts: string[]
  evidenceRefs: string[]
  uncertainty: string
  recommendedAction: string
}

type CanonicalMarketBriefDraft = Omit<MarketBrief, 'schemaVersion' | 'version' | 'fingerprint' | 'tenantId' | 'productId' | 'productProfileVersion' | 'productProfileFingerprint' | 'freshness' | 'evidenceRefs'>
type CanonicalStrategyDraft = Omit<BuyerSearchStrategy, 'schemaVersion' | 'version' | 'fingerprint' | 'tenantId' | 'productId' | 'productProfileVersion' | 'productProfileFingerprint' | 'marketBriefVersion' | 'marketBriefFingerprint' | 'freshness'>

export function createMarketBrief(input: MarketBriefInput): MarketBrief {
  assertProfile(input.profile)
  assertFreshnessAsOf(input.freshness, input.asOf)
  const evidence = indexEvidence(input.evidence, input.profile.tenantId)
  const freshness = evaluateEvidenceFreshness(evidence, input.asOf, input.freshness.maxAgeDays)
  const staleRefs = freshness.staleRefs
  const draft = canonicalBriefDraft(input.draft, staleRefs)
  const effectiveEvidenceRefs = sortedUnique([
    ...collectProfileEvidenceRefs(input.profile),
    ...collectBriefRefs(draft),
  ])
  assertEvidence(effectiveEvidenceRefs, evidence)
  const withoutFingerprint = {
    schemaVersion: 'market-brief/v1' as const,
    // MarketBrief version has already been validated as a raw, bounded
    // identity at the contract/core boundary. Never normalize it here: the
    // caller-supplied bytes must flow unchanged into artifact and domain
    // identities.
    version: input.version,
    tenantId: input.profile.tenantId.trim(),
    productId: input.profile.productId.trim(),
    productProfileVersion: input.profile.profileVersion.trim(),
    productProfileFingerprint: input.profile.profileFingerprint,
    ...draft,
    freshness: input.freshness,
    evidenceRefs: effectiveEvidenceRefs,
  }
  return marketBriefSchema.parse({ ...withoutFingerprint, fingerprint: sha256(canonicalJson(withoutFingerprint)) })
}

export function createBuyerSearchStrategy(input: BuyerSearchStrategyInput): BuyerSearchStrategy {
  assertProfile(input.profile)
  assertArtifactFingerprint(input.marketBrief, 'MARKET_BRIEF_FINGERPRINT_MISMATCH')
  assertScope(input.marketBrief, input.profile)
  assertFreshnessAsOf(input.freshness, input.asOf)
  const evidence = indexEvidence(input.evidence, input.profile.tenantId)
  const freshness = evaluateEvidenceFreshness(evidence, input.asOf, input.draft.evidenceRequirements.freshnessWindowDays)
  const staleRefs = freshness.staleRefs
  const draft = canonicalStrategyDraft(input.draft, staleRefs)
  const effectiveEvidenceRefs = sortedUnique([
    ...collectProfileEvidenceRefs(input.profile),
    ...input.marketBrief.evidenceRefs,
    ...draft.evidenceRefs,
    ...collectStrategyRefs(draft),
  ])
  assertEvidence(effectiveEvidenceRefs, evidence)
  if (input.draft.executionMode === 'EXECUTABLE') {
    const referencedEvidenceCount = sortedUnique(input.draft.evidenceRefs).length
    if (referencedEvidenceCount < input.draft.evidenceRequirements.minimumEvidenceRefs) {
      throw new Error('MARKET_SEARCH_MINIMUM_EVIDENCE_REFS_UNSATISFIED')
    }
    if (effectiveEvidenceRefs.some((ref) => staleRefs.has(ref))) {
      throw new Error('MARKET_SEARCH_EXECUTABLE_EVIDENCE_STALE')
    }
    if (effectiveEvidenceRefs.some((ref) => freshness.futureObservationRefs.has(ref))) {
      throw new Error('MARKET_SEARCH_EXECUTABLE_EVIDENCE_FUTURE_OBSERVATION')
    }
    assertRequiredEvidenceTypes(input.draft, evidence)
  }
  const withoutFingerprint = {
    schemaVersion: 'buyer-search-strategy/v1' as const,
    version: input.version.trim(),
    tenantId: input.profile.tenantId.trim(),
    productId: input.profile.productId.trim(),
    productProfileVersion: input.profile.profileVersion.trim(),
    productProfileFingerprint: input.profile.profileFingerprint,
    marketBriefVersion: input.marketBrief.version,
    marketBriefFingerprint: input.marketBrief.fingerprint,
    ...draft,
    freshness: input.freshness,
  }
  return buyerSearchStrategySchema.parse({ ...withoutFingerprint, fingerprint: sha256(canonicalJson(withoutFingerprint)) })
}

export function createMarketSignalChangeProposal(input: MarketSignalChangeProposalInput): MarketSignalChangeProposal {
  assertProfile(input.profile)
  assertArtifactFingerprint(input.marketBrief, 'MARKET_BRIEF_FINGERPRINT_MISMATCH')
  assertArtifactFingerprint(input.strategy, 'BUYER_SEARCH_STRATEGY_FINGERPRINT_MISMATCH')
  assertScope(input.marketBrief, input.profile)
  assertScope(input.strategy, input.profile)
  if (input.strategy.marketBriefVersion !== input.marketBrief.version || input.strategy.marketBriefFingerprint !== input.marketBrief.fingerprint) {
    throw new Error('MARKET_SIGNAL_MARKET_BRIEF_MISMATCH')
  }
  const evidence = indexEvidence(input.evidence, input.profile.tenantId)
  const refs = sortedUnique(input.evidenceRefs)
  assertEvidence(refs, evidence)
  const withoutFingerprint = {
    schemaVersion: 'market-signal-change-proposal/v1' as const,
    proposalId: input.proposalId.trim(), status: 'REVIEW_REQUIRED' as const,
    tenantId: input.profile.tenantId.trim(), productId: input.profile.productId.trim(),
    productProfileVersion: input.profile.profileVersion.trim(), productProfileFingerprint: input.profile.profileFingerprint,
    marketBriefVersion: input.marketBrief.version, marketBriefFingerprint: input.marketBrief.fingerprint,
    searchStrategyVersion: input.strategy.version, searchStrategyFingerprint: input.strategy.fingerprint,
    changedAssumption: {
      before: input.changedAssumption.before, after: input.changedAssumption.after,
      statement: input.changedAssumption.statement.trim(),
    },
    affectedArtifacts: sortedUnique(input.affectedArtifacts), evidenceRefs: refs,
    uncertainty: input.uncertainty.trim(), recommendedAction: input.recommendedAction.trim(), observedAt: input.observedAt,
  }
  return marketSignalChangeProposalSchema.parse(withoutFingerprint)
}

function assertProfile(profile: ProductQualificationProfile): void {
  if (!profile.tenantId.trim() || !profile.productId.trim() || !profile.profileVersion.trim() || !/^[a-f0-9]{64}$/.test(profile.profileFingerprint)) {
    throw new Error('INVALID_PRODUCT_PROFILE_BINDING')
  }
  const { profileFingerprint, ...draft } = profile
  const canonical = createProductQualificationProfile(draft)
  if (canonical.profileFingerprint !== profileFingerprint) throw new Error('PRODUCT_PROFILE_FINGERPRINT_MISMATCH')
}

function assertArtifactFingerprint(artifact: MarketBrief | BuyerSearchStrategy, errorCode: string): void {
  const { fingerprint, ...content } = artifact
  if (sha256(canonicalJson(content)) !== fingerprint) throw new Error(errorCode)
}

function assertFreshnessAsOf(freshness: MarketBrief['freshness'], asOf: string): void {
  const asOfMs = parseStrictIsoTimestamp(asOf)
  const capturedAtMs = parseTimestamp(freshness.capturedAt)
  if (asOfMs === null || capturedAtMs === null || capturedAtMs > asOfMs) throw new Error('MARKET_SEARCH_FRESHNESS_AS_OF_INVALID')
}

function assertScope(artifact: { tenantId: string; productId: string; productProfileVersion: string; productProfileFingerprint: string }, profile: ProductQualificationProfile): void {
  if (artifact.tenantId !== profile.tenantId || artifact.productId !== profile.productId || artifact.productProfileVersion !== profile.profileVersion || artifact.productProfileFingerprint !== profile.profileFingerprint) {
    throw new Error('PRODUCT_PROFILE_BINDING_MISMATCH')
  }
}

function indexEvidence(input: MarketSearchEvidenceDescriptor[], tenantId: string): Map<string, MarketSearchEvidenceDescriptor> {
  const result = new Map<string, MarketSearchEvidenceDescriptor>()
  for (const item of input) {
    const id = item.id.trim()
    if (!id || item.tenantId.trim() !== tenantId) throw new Error('MARKET_SEARCH_EVIDENCE_TENANT_MISMATCH')
    if (result.has(id)) throw new Error('MARKET_SEARCH_EVIDENCE_DUPLICATE')
    result.set(id, { ...item, id, tenantId: item.tenantId.trim() })
  }
  return result
}

function assertEvidence(refs: string[], evidence: Map<string, MarketSearchEvidenceDescriptor>): void {
  for (const ref of refs) if (!evidence.has(ref.trim())) throw new Error(`MARKET_SEARCH_EVIDENCE_UNRESOLVED:${ref}`)
}

function assertRequiredEvidenceTypes(draft: BuyerSearchStrategyDraft, evidence: Map<string, MarketSearchEvidenceDescriptor>): void {
  const referenced = new Set(draft.evidenceRefs.map((ref) => ref.trim()))
  for (const requiredType of draft.evidenceRequirements.requiredTypes.map((value) => value.trim())) {
    const satisfied = [...referenced].some((ref) => evidence.get(ref)?.evidenceType?.trim() === requiredType)
    if (!satisfied) throw new Error(`MARKET_SEARCH_REQUIRED_EVIDENCE_TYPE_UNSATISFIED:${requiredType}`)
  }
}

function canonicalBriefDraft(draft: MarketBriefDraft, staleRefs: Set<string>): CanonicalMarketBriefDraft {
  return {
    targetGeographies: sortedUnique(draft.targetGeographies), excludedGeographies: sortedUnique(draft.excludedGeographies),
    buyerArchetypes: sortedUnique(draft.buyerArchetypes), applications: sortedUnique(draft.applications), demandPatterns: sortedUnique(draft.demandPatterns),
    vocabulary: {
      exactTerms: sortedUniqueSearchTerms(draft.vocabulary.exactTerms), synonyms: sortedUniqueSearchTerms(draft.vocabulary.synonyms), hsCodes: sortedUnique(draft.vocabulary.hsCodes),
      localLanguageTerms: mergeLocalLanguageTerms(draft.vocabulary.localLanguageTerms),
    },
    negativeTerms: sortedUnique(draft.negativeTerms), disqualifiers: sortedUnique(draft.disqualifiers),
    timingHypotheses: draft.timingHypotheses.map((value) => canonicalHypothesis(value, staleRefs)), constraints: draft.constraints.map((value) => canonicalHypothesis(value, staleRefs)), assumptions: draft.assumptions.map((value) => canonicalStatement(value, staleRefs)),
    inclusionRules: sortedUnique(draft.inclusionRules), exclusionRules: sortedUnique(draft.exclusionRules),
  }
}

function canonicalStrategyDraft(draft: BuyerSearchStrategyDraft, staleRefs: Set<string>): CanonicalStrategyDraft {
  return {
    queryFamilies: draft.queryFamilies.map((family) => ({ type: family.type, terms: sortedUniqueSearchTerms(family.terms), geographyCodes: sortedUnique(family.geographyCodes), ...(family.language ? { language: family.language.trim() } : {}), ...(family.discoverySource ? { discoverySource: family.discoverySource } : {}) })),
    inclusionRules: sortedUnique(draft.inclusionRules), exclusionRules: sortedUnique(draft.exclusionRules), executionMode: draft.executionMode,
    evidenceRequirements: { requiredTypes: sortedUnique(draft.evidenceRequirements.requiredTypes), minimumEvidenceRefs: draft.evidenceRequirements.minimumEvidenceRefs, freshnessWindowDays: draft.evidenceRequirements.freshnessWindowDays },
    assumptions: draft.assumptions.map((value) => canonicalStatement(value, staleRefs)), evidenceRefs: sortedUnique(draft.evidenceRefs), budgets: draft.budgets,
    deduplicationKeys: sortedUnique(draft.deduplicationKeys) as BuyerSearchStrategy['deduplicationKeys'],
    ...(draft.requiredCapabilities ? { requiredCapabilities: sortedUnique(draft.requiredCapabilities) as NonNullable<BuyerSearchStrategy['requiredCapabilities']> } : {}),
  }
}

function canonicalHypothesis(value: EvidenceAwareHypothesisDraft, staleRefs: Set<string>): { state: EvidenceAwareHypothesisDraft['state']; reason: string; evidenceRefs: string[] } {
  const evidenceRefs = sortedUnique(value.evidenceRefs)
  return { state: value.state === 'CONFIRMED' && evidenceRefs.some((ref) => staleRefs.has(ref)) ? 'STALE' : value.state, reason: value.reason.trim(), evidenceRefs }
}

function canonicalStatement(value: EvidenceAwareStatementDraft, staleRefs: Set<string>): { state: EvidenceAwareStatementDraft['state']; reason: string; evidenceRefs: string[]; statement: string } {
  return { ...canonicalHypothesis(value, staleRefs), statement: value.statement.trim() }
}

function mergeLocalLanguageTerms(values: Array<{ language: string; terms: string[] }>): Array<{ language: string; terms: string[] }> {
  const merged = new Map<string, string[]>()
  for (const value of values) {
    const language = value.language.trim()
    merged.set(language, [...(merged.get(language) ?? []), ...value.terms])
  }
  return [...merged.entries()]
    .map(([language, terms]) => ({ language, terms: sortedUniqueSearchTerms(terms) }))
    .sort((left, right) => compareCodeUnits(left.language, right.language))
}

function collectBriefRefs(draft: Pick<MarketBriefDraft, 'timingHypotheses' | 'constraints' | 'assumptions'> | Pick<CanonicalMarketBriefDraft, 'timingHypotheses' | 'constraints' | 'assumptions'>): string[] {
  return [...draft.timingHypotheses, ...draft.constraints, ...draft.assumptions].flatMap((item) => item.evidenceRefs)
}

function collectStrategyRefs(draft: Pick<BuyerSearchStrategyDraft, 'assumptions'> | Pick<CanonicalStrategyDraft, 'assumptions'>): string[] {
  return draft.assumptions.flatMap((item) => item.evidenceRefs)
}

function collectProfileEvidenceRefs(profile: ProductQualificationProfile): string[] {
  const facts = [
    ...Object.values(profile.identity),
    ...Object.values(profile.capabilities),
    ...Object.values(profile.commercial),
    ...Object.values(profile.markets),
    ...Object.values(profile.buyerTargeting),
    ...Object.values(profile.disqualifiers),
  ] as QualificationFact<unknown>[]
  return sortedUnique([
    ...profile.evidenceRefs,
    ...profile.unstructuredEvidenceRefs,
    ...facts.flatMap((fact) => [
      ...fact.evidenceRefs,
      ...(fact.derivation?.inputEvidenceRefs ?? []),
      ...(fact.contradiction?.evidenceRefs ?? []),
    ]),
  ])
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort(compareCodeUnits)
}

function sortedUniqueSearchTerms(values: readonly string[]): string[] {
  const groups = new Map<string, Set<string>>()
  for (const value of values) {
    const trimmed = value.trim()
    if (!trimmed) continue
    const key = trimmed.toLocaleLowerCase('und')
    const variants = groups.get(key) ?? new Set<string>()
    variants.add(trimmed)
    groups.set(key, variants)
  }
  return [...groups.entries()]
    .map(([key, variants]) => variants.size > 1 ? key : [...variants][0] as string)
    .sort(compareCodeUnits)
}

function compareCodeUnits(left: string, right: string): number {
  const length = Math.min(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const difference = left.charCodeAt(index) - right.charCodeAt(index)
    if (difference !== 0) return difference
  }
  return left.length - right.length
}

function evaluateEvidenceFreshness(evidence: Map<string, MarketSearchEvidenceDescriptor>, asOf: string, maxAgeDays: number): { staleRefs: Set<string>; futureObservationRefs: Set<string> } {
  const asOfMs = parseStrictIsoTimestamp(asOf)
  if (asOfMs === null) throw new Error('MARKET_SEARCH_FRESHNESS_AS_OF_INVALID')
  const staleRefs = new Set<string>()
  const futureObservationRefs = new Set<string>()
  for (const [id, descriptor] of evidence) {
    const capturedAtMs = descriptor.capturedAt ? parseEvidenceTimestamp(descriptor.capturedAt, id) : null
    const observedAtMs = descriptor.observedAt ? parseEvidenceTimestamp(descriptor.observedAt, id) : null
    const observedFromMs = descriptor.observedFrom ? parseEvidenceDateOrTimestamp(descriptor.observedFrom, id) : null
    const observedToMs = descriptor.observedTo ? parseEvidenceDateOrTimestamp(descriptor.observedTo, id) : null
    const expiresAtMs = descriptor.expiresAt ? parseEvidenceTimestamp(descriptor.expiresAt, id) : null
    if (observedFromMs !== null && observedToMs !== null && observedFromMs > observedToMs) throw new Error(`MARKET_SEARCH_EVIDENCE_TIMESTAMP_INVALID:${id}`)
    if (capturedAtMs !== null && capturedAtMs > asOfMs) throw new Error(`MARKET_SEARCH_EVIDENCE_TIMESTAMP_AFTER_AS_OF:${id}`)
    if ((observedAtMs !== null && observedAtMs > asOfMs) || (observedFromMs !== null && observedFromMs > asOfMs) || (observedToMs !== null && observedToMs > asOfMs)) futureObservationRefs.add(id)
    const latestObservationMs = observedToMs ?? observedAtMs ?? capturedAtMs
    if ((expiresAtMs !== null && expiresAtMs <= asOfMs) || (latestObservationMs !== null && asOfMs - latestObservationMs > maxAgeDays * 86_400_000)) staleRefs.add(id)
  }
  return { staleRefs, futureObservationRefs }
}

function parseEvidenceTimestamp(value: string, evidenceId: string): number {
  const parsed = parseStrictIsoTimestamp(value)
  if (parsed === null) throw new Error(`MARKET_SEARCH_EVIDENCE_TIMESTAMP_INVALID:${evidenceId}`)
  return parsed
}

function parseEvidenceDateOrTimestamp(value: string, evidenceId: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    assertCalendarDate(value, evidenceId)
    return parseTimestamp(`${value}T00:00:00.000Z`) as number
  }
  return parseEvidenceTimestamp(value, evidenceId)
}

function assertCalendarDate(value: string, evidenceId: string): void {
  const parsed = parseTimestamp(`${value}T00:00:00.000Z`)
  if (parsed === null || new Date(parsed).toISOString().slice(0, 10) !== value) throw new Error(`MARKET_SEARCH_EVIDENCE_TIMESTAMP_INVALID:${evidenceId}`)
}

function parseStrictIsoTimestamp(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(value)
  if (!match) return null
  const [, year, month, day, hour, minute, second, offsetHour, offsetMinute] = match
  const date = `${year}-${month}-${day}`
  const dateMs = parseTimestamp(`${date}T00:00:00.000Z`)
  if (dateMs === null || new Date(dateMs).toISOString().slice(0, 10) !== date) return null
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return null
  if ((offsetHour !== undefined && Number(offsetHour) > 23) || (offsetMinute !== undefined && Number(offsetMinute) > 59)) return null
  return parseTimestamp(value)
}

function parseTimestamp(value: string): number | null {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value))
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}
