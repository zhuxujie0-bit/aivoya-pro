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
} from './product-qualification-profile.js'

export interface MarketSearchEvidenceDescriptor extends ProductQualificationEvidenceDescriptor {
  capturedAt?: string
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
}

export interface QueryFamilyDraft {
  type: 'EXACT' | 'SYNONYM' | 'HS_CODE' | 'CATEGORY' | 'REGIONAL'
  terms: string[]
  geographyCodes: string[]
  language?: string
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
  version: string
  freshness: MarketBrief['freshness']
  draft: MarketBriefDraft
}

export interface BuyerSearchStrategyInput {
  profile: ProductQualificationProfile
  marketBrief: MarketBrief
  evidence: MarketSearchEvidenceDescriptor[]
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
  const evidence = indexEvidence(input.evidence, input.profile.tenantId)
  const draft = canonicalBriefDraft(input.draft)
  assertEvidence([...input.profile.evidenceRefs, ...collectBriefRefs(draft)], evidence)
  const withoutFingerprint = {
    schemaVersion: 'market-brief/v1' as const,
    version: input.version.trim(),
    tenantId: input.profile.tenantId.trim(),
    productId: input.profile.productId.trim(),
    productProfileVersion: input.profile.profileVersion.trim(),
    productProfileFingerprint: input.profile.profileFingerprint,
    ...draft,
    freshness: input.freshness,
    evidenceRefs: sortedUnique([...input.profile.evidenceRefs, ...collectBriefRefs(input.draft)]),
  }
  return marketBriefSchema.parse({ ...withoutFingerprint, fingerprint: sha256(canonicalJson(withoutFingerprint)) })
}

export function createBuyerSearchStrategy(input: BuyerSearchStrategyInput): BuyerSearchStrategy {
  assertProfile(input.profile)
  assertScope(input.marketBrief, input.profile)
  const evidence = indexEvidence(input.evidence, input.profile.tenantId)
  const draft = canonicalStrategyDraft(input.draft)
  assertEvidence([...input.profile.evidenceRefs, ...input.marketBrief.evidenceRefs, ...draft.evidenceRefs, ...collectStrategyRefs(draft)], evidence)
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

function canonicalBriefDraft(draft: MarketBriefDraft): CanonicalMarketBriefDraft {
  return {
    targetGeographies: sortedUnique(draft.targetGeographies), excludedGeographies: sortedUnique(draft.excludedGeographies),
    buyerArchetypes: sortedUnique(draft.buyerArchetypes), applications: sortedUnique(draft.applications), demandPatterns: sortedUnique(draft.demandPatterns),
    vocabulary: {
      exactTerms: sortedUnique(draft.vocabulary.exactTerms), synonyms: sortedUnique(draft.vocabulary.synonyms), hsCodes: sortedUnique(draft.vocabulary.hsCodes),
      localLanguageTerms: draft.vocabulary.localLanguageTerms.map((item) => ({ language: item.language.trim(), terms: sortedUnique(item.terms) })).sort((a, b) => a.language.localeCompare(b.language)),
    },
    negativeTerms: sortedUnique(draft.negativeTerms), disqualifiers: sortedUnique(draft.disqualifiers),
    timingHypotheses: draft.timingHypotheses.map(canonicalHypothesis), constraints: draft.constraints.map(canonicalHypothesis), assumptions: draft.assumptions.map(canonicalStatement),
    inclusionRules: sortedUnique(draft.inclusionRules), exclusionRules: sortedUnique(draft.exclusionRules),
  }
}

function canonicalStrategyDraft(draft: BuyerSearchStrategyDraft): CanonicalStrategyDraft {
  return {
    queryFamilies: draft.queryFamilies.map((family) => ({ type: family.type, terms: sortedUnique(family.terms), geographyCodes: sortedUnique(family.geographyCodes), ...(family.language ? { language: family.language.trim() } : {}) })),
    inclusionRules: sortedUnique(draft.inclusionRules), exclusionRules: sortedUnique(draft.exclusionRules), executionMode: draft.executionMode,
    evidenceRequirements: { requiredTypes: sortedUnique(draft.evidenceRequirements.requiredTypes), minimumEvidenceRefs: draft.evidenceRequirements.minimumEvidenceRefs, freshnessWindowDays: draft.evidenceRequirements.freshnessWindowDays },
    assumptions: draft.assumptions.map(canonicalStatement), evidenceRefs: sortedUnique(draft.evidenceRefs), budgets: draft.budgets,
    deduplicationKeys: sortedUnique(draft.deduplicationKeys) as BuyerSearchStrategy['deduplicationKeys'],
  }
}

function canonicalHypothesis(value: EvidenceAwareHypothesisDraft): { state: EvidenceAwareHypothesisDraft['state']; reason: string; evidenceRefs: string[] } {
  return { state: value.state, reason: value.reason.trim(), evidenceRefs: sortedUnique(value.evidenceRefs) }
}

function canonicalStatement(value: EvidenceAwareStatementDraft): { state: EvidenceAwareStatementDraft['state']; reason: string; evidenceRefs: string[]; statement: string } {
  return { ...canonicalHypothesis(value), statement: value.statement.trim() }
}

function collectBriefRefs(draft: Pick<MarketBriefDraft, 'timingHypotheses' | 'constraints' | 'assumptions'> | Pick<CanonicalMarketBriefDraft, 'timingHypotheses' | 'constraints' | 'assumptions'>): string[] {
  return [...draft.timingHypotheses, ...draft.constraints, ...draft.assumptions].flatMap((item) => item.evidenceRefs)
}

function collectStrategyRefs(draft: Pick<BuyerSearchStrategyDraft, 'assumptions'> | Pick<CanonicalStrategyDraft, 'assumptions'>): string[] {
  return draft.assumptions.flatMap((item) => item.evidenceRefs)
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b))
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
