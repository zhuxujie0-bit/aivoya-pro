import { z } from 'zod'

import {
  agentRunContextSchema,
  agentSha256Schema,
  agentSkillInputSchema,
  agentSkillResultSchema,
} from './agent-runtime.js'

/**
 * The public boundary for the buyer-discovery Skill.
 *
 * The request names provider responses; it never carries them. The payloads are read back through
 * the provider port, so a caller has nowhere to put a finished candidate list even if it wanted to
 * — the shape itself is the guarantee that discovery is derived rather than relayed.
 */

export const LIEYING_DISCOVER_BUYERS_SKILL_ID = 'lieying/discover-buyers' as const
export const LIEYING_DISCOVER_MODULE_VERSION = 'lieying-discover-buyers/1' as const
export const BUYER_DISCOVERY_RUN_SCHEMA_VERSION = 'buyer-discovery-run/v1' as const

const identifierSchema = z.string().trim().min(1).max(256)
const shortTextSchema = z.string().trim().min(1).max(1_000)

export const lieyingDiscoveryQueryFamilySchema = z.object({
  familyId: identifierSchema,
  providerId: identifierSchema,
  terms: z.array(shortTextSchema).min(1).max(200),
  geographyCodes: z.array(shortTextSchema).max(200),
}).strict()

/** A pointer to one provider response. The body lives behind the provider port, not in here. */
export const lieyingProviderResponseRefSchema = z.object({
  fixtureId: identifierSchema,
  familyId: identifierSchema,
  providerId: identifierSchema,
  retrievedAt: z.string().datetime(),
  sourceConfidence: z.number().finite().min(0).max(1),
  sourceUri: z.string().url().max(2_000).optional(),
  license: shortTextSchema.optional(),
}).strict()

export const lieyingDiscoveryExclusionsSchema = z.object({
  excludedGeographyCodes: z.array(shortTextSchema).max(500),
  intermediaryNamePatterns: z.array(shortTextSchema).max(500),
}).strict()

export const lieyingDiscoveryBudgetSchema = z.object({
  maxProviderCalls: z.number().int().min(1).max(100),
  maxCandidates: z.number().int().min(1).max(10_000),
}).strict()

export const lieyingDiscoveryBindingSchema = z.object({
  productQualificationProfileVersion: z.string().trim().min(1).max(128),
  productQualificationProfileFingerprint: agentSha256Schema,
  searchStrategyVersion: z.string().trim().min(1).max(128),
  searchStrategyFingerprint: agentSha256Schema,
}).strict()

export const lieyingDiscoverBuyersDataSchema = z.object({
  binding: lieyingDiscoveryBindingSchema,
  budget: lieyingDiscoveryBudgetSchema,
  queryFamilies: z.array(lieyingDiscoveryQueryFamilySchema).min(1).max(50),
  exclusions: lieyingDiscoveryExclusionsSchema,
  providerResponses: z.array(lieyingProviderResponseRefSchema).min(1).max(100),
}).strict().superRefine((data, context) => {
  const families = new Set(data.queryFamilies.map((family) => family.familyId))
  if (families.size !== data.queryFamilies.length) {
    context.addIssue({ code: 'custom', path: ['queryFamilies'], message: 'query families must be distinct' })
  }
  const fixtures = new Set(data.providerResponses.map((response) => response.fixtureId))
  if (fixtures.size !== data.providerResponses.length) {
    context.addIssue({ code: 'custom', path: ['providerResponses'], message: 'provider responses must be distinct' })
  }
})

export const lieyingDiscoverBuyersInputSchema = agentSkillInputSchema.safeExtend({
  context: agentRunContextSchema,
  data: lieyingDiscoverBuyersDataSchema,
}).superRefine((input, context) => {
  if (input.context.agentId !== 'lieying') {
    context.addIssue({ code: 'custom', path: ['context', 'agentId'], message: 'Lieying discovery requires lieying Agent context' })
  }
  if (input.evidenceRefs.some((ref) => ref.tenantId !== input.context.tenantId)) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'cross-tenant evidence' })
  }
  // Discovery creates its own evidence from provider responses; nothing may be handed in ahead of
  // the search, or the Skill would be signing off on records it never retrieved.
  if (input.evidenceRefs.length > 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'discovery must produce its own evidence, not receive it' })
  }
})

export const lieyingDiscoveredCandidateSchema = z.object({
  candidateId: identifierSchema,
  candidateFingerprint: agentSha256Schema,
  dedupKey: shortTextSchema,
  dedupBasis: z.enum(['website-domain', 'name-and-country', 'provider-record']),
  matchKeys: z.array(shortTextSchema).min(1).max(10),
  strongKey: shortTextSchema.optional(),
  weakKey: shortTextSchema.optional(),
  familyId: identifierSchema,
  providerId: identifierSchema,
}).strict()

export const lieyingExcludedCandidateSchema = z.object({
  candidateId: identifierSchema,
  dedupKey: shortTextSchema,
  reasonCode: z.enum(['EXCLUDED_GEOGRAPHY', 'LIKELY_INTERMEDIARY']),
  detail: shortTextSchema,
}).strict()

export const lieyingDuplicateGroupSchema = z.object({
  dedupKey: shortTextSchema,
  candidateIds: z.array(identifierSchema).min(2).max(1_000),
}).strict()

export const lieyingManualReviewSignalSchema = z.object({
  reasonCode: z.literal('POSSIBLE_DUPLICATE_REQUIRES_REVIEW'),
  dedupKey: shortTextSchema,
  candidateIds: z.array(identifierSchema).min(2).max(1_000),
  detail: shortTextSchema,
}).strict()

export const lieyingProviderUsageSchema = z.object({
  providerId: identifierSchema,
  familyId: identifierSchema,
  calls: z.number().int().min(0).max(1_000),
  rowsReturned: z.number().int().min(0).max(100_000),
  candidatesDerived: z.number().int().min(0).max(100_000),
}).strict()

export const lieyingDiscoveryStoppedReasonCodeSchema = z.enum([
  'no_query_family',
  'response_ownership_unverifiable',
  'provider_budget_exhausted',
  'unsupported_provider',
  'no_provider_rows',
  /** Two answers claiming one question. Previously it crashed the run definition instead. */
  'duplicate_response',
])

/** What a provider could not tell us about one record, kept per record rather than flattened. */
export const lieyingDiscoveryWarningSchema = z.object({
  providerId: identifierSchema,
  code: z.string().trim().min(1).max(128),
  providerRecordId: identifierSchema,
  missingFields: z.array(shortTextSchema).max(100),
}).strict()

const discoveryOutcomeBaseSchema = z.object({
  discoveryRunId: identifierSchema,
  discoveryRunFingerprint: agentSha256Schema,
  candidates: z.array(lieyingDiscoveredCandidateSchema).max(10_000),
  excluded: z.array(lieyingExcludedCandidateSchema).max(10_000),
  /** Asserted to be the same business, on the strength of a shared company website. */
  duplicateGroups: z.array(lieyingDuplicateGroupSchema).max(10_000),
  /**
   * May be the same business, on a shared name and country. Kept apart from the assertion above
   * because two firms can share both — a review merged a German tool maker with a US retailer by
   * treating weak agreement as proof.
   */
  possibleDuplicateGroups: z.array(lieyingDuplicateGroupSchema).max(10_000),
  /** Concrete manual work emitted for every possible group that cannot be upgraded safely. */
  manualReviewSignals: z.array(lieyingManualReviewSignalSchema).max(10_000),
  /** Exclusion entries that matched no candidate. Reported so a broken exclusion is not silent. */
  unmatchedExclusions: z.array(shortTextSchema).max(1_000),
  providerUsage: z.array(lieyingProviderUsageSchema).min(1).max(100),
  warnings: z.array(lieyingDiscoveryWarningSchema).max(1_000),
  artifact: z.record(z.string(), z.unknown()),
})

export const lieyingDiscoverBuyersResultDataSchema = z.union([
  discoveryOutcomeBaseSchema.safeExtend({
    discoveryState: z.literal('DISCOVERED'),
    reviewReasons: z.array(z.string()).length(0),
  }).strict(),
  discoveryOutcomeBaseSchema.safeExtend({
    discoveryState: z.literal('REVIEW_REQUIRED'),
    reviewReasons: z.array(z.enum(['ALL_CANDIDATES_EXCLUDED', 'CANDIDATE_CAP_REACHED'])).min(1).max(10),
  }).strict(),
  z.object({
    reasonCode: z.string().trim().min(1).max(128),
    summary: shortTextSchema,
  }).strict(),
])

export const lieyingDiscoverBuyersResultSchema = agentSkillResultSchema.safeExtend({
  skillId: z.literal(LIEYING_DISCOVER_BUYERS_SKILL_ID),
  data: lieyingDiscoverBuyersResultDataSchema,
}).superRefine((result, context) => {
  const data = result.data as { discoveryState?: string; reasonCode?: string; candidates?: unknown[] }
  if (result.status === 'completed' && data.discoveryState !== 'DISCOVERED') {
    context.addIssue({ code: 'custom', path: ['data', 'discoveryState'], message: 'completed discovery requires DISCOVERED data' })
  }
  if (result.status === 'needs_review' && data.discoveryState !== 'REVIEW_REQUIRED') {
    context.addIssue({ code: 'custom', path: ['data', 'discoveryState'], message: 'needs_review discovery requires REVIEW_REQUIRED data' })
  }
  if ((result.status === 'stopped' || result.status === 'failed') && !data.reasonCode) {
    context.addIssue({ code: 'custom', path: ['data', 'reasonCode'], message: 'terminal discovery requires a safe reason code' })
  }
  if (result.status === 'stopped' && !lieyingDiscoveryStoppedReasonCodeSchema.safeParse(data.reasonCode).success) {
    context.addIssue({ code: 'custom', path: ['data', 'reasonCode'], message: 'stopped reasonCode must match the public stopped contract' })
  }
  // Discovery hands every surviving candidate to identity verification; a completed run that found
  // nobody has nothing to hand on and should not have completed.
  if (result.status === 'completed') {
    if (result.nextHandoffs.join(',') !== 'lieying/verify-company-identity') {
      context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'completed discovery requires the verify-company-identity output intent' })
    }
    if (!data.candidates || data.candidates.length === 0) {
      context.addIssue({ code: 'custom', path: ['data', 'candidates'], message: 'completed discovery must carry at least one candidate' })
    }
  }
  if (result.status !== 'completed' && result.nextHandoffs.length > 0) {
    context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'non-completed discovery cannot hand off' })
  }
  if ((result.status === 'stopped' || result.status === 'failed') && result.evidenceRefs.length > 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'stopped and failed discovery cannot project evidence' })
  }
})

export type LieyingDiscoverBuyersInput = z.infer<typeof lieyingDiscoverBuyersInputSchema>
export type LieyingDiscoverBuyersResult = z.infer<typeof lieyingDiscoverBuyersResultSchema>
export type LieyingProviderResponseRef = z.infer<typeof lieyingProviderResponseRefSchema>
