import { z } from 'zod'

import { agentOpaqueVersionSchema } from './agent-runtime.js'

const idSchema = z.string().trim().min(1).max(256)
const textSchema = z.string().trim().min(1).max(1_000)

/**
 * The one bounded, opaque market-brief version validator, shared with the
 * Guanlan portable input contract (exported there as
 * guanlanTargetMarketBriefVersionSchema) so the two layers cannot drift. The
 * value stays opaque — no SemVer shape is required — but the artifact owns a
 * disjoint `market-brief/` namespace. The raw caller string is validated
 * without trim/transform so an accepted value is echoed byte-for-byte. Empty
 * suffixes, boundary spaces, controls, overlong values, and every reserved
 * non-brief artifact namespace are rejected. Where brief and profile versions
 * share the opaque value space (e.g. proposal affectedArtifacts), explicit
 * top-level membership/lineage refinements stay authoritative.
 */
const RESERVED_NON_BRIEF_VERSION_NAMESPACES = [
  'market-brief/',
  'buyer-search-strategy/',
  'market-signal-change-proposal/',
  'product-qualification-profile-v2-2/',
  'xiwei-profile/',
  'xiwei-product-',
  'seller-profile/',
  'product-profile/',
  'product-v3:',
  'profile/',
  'xiwei-approved-recalibration/',
  'product-profile-diff/',
  'product-profile-proposal/',
  'approved-recalibration/',
  'trade-evidence/',
  'candidate-company/',
  'discovery-evidence/',
  'buyer-discovery/',
  'buyer-discovery-request/',
] as const

export const marketBriefVersionSchema = z.string()
  .min(1)
  .max(128)
  .regex(/^[\x20-\x7E]+$/, { message: 'must be printable ASCII without control characters' })
  .refine((value) => value[0] !== ' ' && value[value.length - 1] !== ' ', {
    message: 'must not have boundary whitespace',
  })
  .refine((value) => value.startsWith('market-brief/') && value.length > 'market-brief/'.length, {
    message: 'must use the market-brief namespace with a nonempty suffix',
  })
  .refine(
    (value) => {
      const suffix = value.slice('market-brief/'.length)
      return !RESERVED_NON_BRIEF_VERSION_NAMESPACES.some((namespace) => suffix.startsWith(namespace))
    },
    { message: 'must not reuse a reserved non-brief artifact namespace' },
  )

/**
 * Strategy versions are opaque caller-owned identities in a disjoint
 * namespace. Keep this as the single transform-free validator shared by the
 * domain artifact, proposals, Guanlan core and Portable input boundary.
 */
export const buyerSearchStrategyVersionSchema = z.string()
  .min(1)
  .max(128)
  .regex(/^[\x20-\x7E]+$/, { message: 'must be printable ASCII without control characters' })
  .refine((value) => value[0] !== ' ' && value[value.length - 1] !== ' ', {
    message: 'must not have boundary whitespace',
  })
  .refine((value) => value.startsWith('buyer-search-strategy/') && value.length > 'buyer-search-strategy/'.length, {
    message: 'must use the buyer-search-strategy namespace with a nonempty suffix',
  })
  .refine(
    (value) => {
      const suffix = value.slice('buyer-search-strategy/'.length)
      return ![
        'market-brief/',
        'buyer-search-strategy/',
        'market-signal-change-proposal/',
        'product-qualification-profile-v2-2/',
        'xiwei-profile/',
        'xiwei-product-',
        'xiwei-approved-recalibration/',
        'seller-profile/',
        'product-profile/',
        'product-profile-diff/',
        'product-profile-proposal/',
        'approved-recalibration/',
        'trade-evidence/',
        'candidate-company/',
        'discovery-evidence/',
        'buyer-discovery/',
        'buyer-discovery-request/',
        'product-v3:',
        'profile/',
      ].some((namespace) => suffix.startsWith(namespace))
    },
    { message: 'must not reuse a reserved non-strategy artifact namespace' },
  )
const productProfileVersionSchema = agentOpaqueVersionSchema
  .regex(/^[\x20-\x7E]+$/)
  .refine(
    (value) => !value.startsWith('market-brief/') && !value.startsWith('buyer-search-strategy/'),
    { message: 'product profile versions cannot use another artifact namespace' },
  )
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/)
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const dateTimeSchema = z.string().datetime({ offset: true })
const evidenceRefsSchema = z.array(idSchema).max(500)
const unknownAwareStateSchema = z.enum(['CONFIRMED', 'UNKNOWN', 'CONTRADICTED', 'STALE'])

const freshnessSchema = z.object({
  capturedAt: dateTimeSchema,
  observedFrom: dateSchema.optional(),
  observedTo: dateSchema.optional(),
  maxAgeDays: z.number().int().nonnegative().max(3_650),
}).strict().superRefine((value, context) => {
  const parseDate = (date: string) => {
    const parsed = new Date(`${date}T00:00:00.000Z`)
    if (Number.isNaN(parsed.getTime())) return null
    return parsed.toISOString().slice(0, 10) === date ? parsed : null
  }
  const observedFrom = value.observedFrom ? parseDate(value.observedFrom) : null
  const observedTo = value.observedTo ? parseDate(value.observedTo) : null
  if (value.observedFrom && !observedFrom) {
    context.addIssue({ code: 'custom', path: ['observedFrom'], message: 'observedFrom must be a real calendar date' })
  }
  if (value.observedTo && !observedTo) {
    context.addIssue({ code: 'custom', path: ['observedTo'], message: 'observedTo must be a real calendar date' })
  }
  if (observedFrom && observedTo && observedFrom > observedTo) {
    context.addIssue({ code: 'custom', path: ['observedFrom'], message: 'observedFrom must not be after observedTo' })
  }
})

export function freshnessSchemaAt(asOf: string) {
  return freshnessSchema.superRefine((value, context) => {
    const asOfMs = Date.parse(asOf)
    const capturedAtMs = Date.parse(value.capturedAt)
    if (!Number.isFinite(asOfMs) || capturedAtMs > asOfMs) {
      context.addIssue({ code: 'custom', path: ['capturedAt'], message: 'capturedAt must not be after explicit asOf' })
    }
  })
}

const evidenceAwareStatementSchema = z.object({
  state: unknownAwareStateSchema,
  statement: textSchema,
  reason: textSchema.optional(),
  evidenceRefs: evidenceRefsSchema,
}).strict().superRefine((value, context) => {
  if (value.state === 'CONFIRMED' && value.evidenceRefs.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'CONFIRMED statements require evidence' })
  }
})

const evidenceAwareHypothesisSchema = z.object({
  state: unknownAwareStateSchema,
  reason: textSchema,
  evidenceRefs: evidenceRefsSchema,
}).strict().superRefine((value, context) => {
  if (value.state === 'CONFIRMED' && value.evidenceRefs.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'CONFIRMED hypotheses require evidence' })
  }
})

const localLanguageTermsSchema = z.object({
  language: z.string().trim().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/),
  terms: z.array(textSchema).min(1).max(100),
}).strict()

export const marketBriefSchema = z.object({
  schemaVersion: z.literal('market-brief/v1'),
  version: marketBriefVersionSchema,
  fingerprint: sha256Schema,
  tenantId: idSchema,
  productId: idSchema,
  productProfileVersion: productProfileVersionSchema,
  productProfileFingerprint: sha256Schema,
  targetGeographies: z.array(textSchema).max(500),
  excludedGeographies: z.array(textSchema).max(500),
  buyerArchetypes: z.array(textSchema).max(100),
  applications: z.array(textSchema).max(500),
  demandPatterns: z.array(textSchema).max(500),
  vocabulary: z.object({
    exactTerms: z.array(textSchema).max(1_000),
    synonyms: z.array(textSchema).max(1_000),
    localLanguageTerms: z.array(localLanguageTermsSchema).max(200),
    hsCodes: z.array(z.string().regex(/^\d{2,10}$/)).max(500),
  }).strict(),
  negativeTerms: z.array(textSchema).max(1_000),
  disqualifiers: z.array(textSchema).max(500),
  timingHypotheses: z.array(evidenceAwareHypothesisSchema).max(500),
  constraints: z.array(evidenceAwareHypothesisSchema).max(500),
  assumptions: z.array(evidenceAwareStatementSchema).max(500),
  inclusionRules: z.array(textSchema).max(500),
  exclusionRules: z.array(textSchema).max(500),
  freshness: freshnessSchema,
  evidenceRefs: evidenceRefsSchema,
}).strict()

/**
 * Deduplication keys are a closed, caller-selectable vocabulary shared by the
 * strategy artifact and the Guanlan design policy. `NORMALIZED_NAME_COUNTRY`
 * is the designated fallback for companies without a website domain.
 */
export const deduplicationKeySchema = z.enum(['CANONICAL_COMPANY_ID', 'DOMAIN', 'PROVIDER_ENTITY_ID', 'NORMALIZED_NAME_COUNTRY'])

/**
 * Discovery source labels keep trade-record retrieval and public business
 * registry retrieval as separate query groups so downstream agreement and
 * conflicts between the two source classes stay visible.
 */
export const discoverySourceSchema = z.enum(['TRADE_RECORD', 'PUBLIC_REGISTRY'])

export const buyerSearchRequiredCapabilitySchema = z.enum([
  'STRUCTURED_EXCLUSIONS',
  'SOURCE_SEPARATED_QUERIES',
  'SELECTABLE_DEDUPLICATION',
])

const queryFamilySchema = z.object({
  type: z.enum(['EXACT', 'SYNONYM', 'HS_CODE', 'CATEGORY', 'REGIONAL']),
  terms: z.array(textSchema).min(1).max(500),
  geographyCodes: z.array(textSchema).max(500),
  language: z.string().trim().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/).optional(),
  discoverySource: discoverySourceSchema.optional(),
}).strict()

const evidenceRequirementsSchema = z.object({
  requiredTypes: z.array(textSchema).max(100),
  minimumEvidenceRefs: z.number().int().nonnegative().max(500),
  freshnessWindowDays: z.number().int().nonnegative().max(3_650),
}).strict()

const budgetsSchema = z.object({
  maxResults: z.number().int().positive().max(1_000_000),
  maxProviderCalls: z.number().int().positive().max(100_000),
  maxCredits: z.number().int().nonnegative().max(100_000_000),
}).strict()

export const buyerSearchStrategySchema = z.object({
  schemaVersion: z.literal('buyer-search-strategy/v1'),
  version: buyerSearchStrategyVersionSchema,
  fingerprint: sha256Schema,
  tenantId: idSchema,
  productId: idSchema,
  productProfileVersion: productProfileVersionSchema,
  productProfileFingerprint: sha256Schema,
  marketBriefVersion: marketBriefVersionSchema,
  marketBriefFingerprint: sha256Schema,
  queryFamilies: z.array(queryFamilySchema).min(1).max(1_000),
  inclusionRules: z.array(textSchema).max(500),
  exclusionRules: z.array(textSchema).max(500),
  executionMode: z.enum(['DRAFT', 'EXECUTABLE']),
  evidenceRequirements: evidenceRequirementsSchema,
  freshness: freshnessSchema,
  assumptions: z.array(evidenceAwareStatementSchema).max(500),
  evidenceRefs: evidenceRefsSchema,
  budgets: budgetsSchema,
  deduplicationKeys: z.array(deduplicationKeySchema).min(1).max(20),
  requiredCapabilities: z.array(buyerSearchRequiredCapabilitySchema).min(1).max(20).optional(),
}).strict().superRefine((value, context) => {
  if (value.executionMode === 'EXECUTABLE' && (
    value.evidenceRefs.length === 0 ||
    value.evidenceRequirements.requiredTypes.length === 0 ||
    value.evidenceRequirements.minimumEvidenceRefs < 1
  )) {
    context.addIssue({ code: 'custom', path: ['evidenceRequirements'], message: 'EXECUTABLE strategies require evidence requirements and evidence references' })
  }
})

export const marketSignalChangeProposalSchema = z.object({
  schemaVersion: z.literal('market-signal-change-proposal/v1'),
  proposalId: idSchema,
  status: z.literal('REVIEW_REQUIRED'),
  tenantId: idSchema,
  productId: idSchema,
  productProfileVersion: productProfileVersionSchema,
  productProfileFingerprint: sha256Schema,
  marketBriefVersion: marketBriefVersionSchema,
  marketBriefFingerprint: sha256Schema,
  searchStrategyVersion: buyerSearchStrategyVersionSchema,
  searchStrategyFingerprint: sha256Schema,
  changedAssumption: z.object({
    before: unknownAwareStateSchema,
    after: unknownAwareStateSchema,
    statement: textSchema,
  }).strict(),
  affectedArtifacts: z.array(z.union([productProfileVersionSchema, marketBriefVersionSchema, buyerSearchStrategyVersionSchema])).min(1).max(100),
  evidenceRefs: evidenceRefsSchema,
  uncertainty: textSchema,
  recommendedAction: textSchema,
  observedAt: dateTimeSchema,
}).strict().superRefine((value, context) => {
  if ((value.changedAssumption.after === 'CONFIRMED' || value.changedAssumption.after === 'CONTRADICTED') && value.evidenceRefs.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'Confirmed or contradicted changes require evidence' })
  }
  const knownVersions = new Set([value.productProfileVersion, value.marketBriefVersion, value.searchStrategyVersion])
  if (knownVersions.size !== 3) {
    context.addIssue({ code: 'custom', path: ['marketBriefVersion'], message: 'proposal artifact identities must be distinct' })
  }
  const affectedVersions = new Set(value.affectedArtifacts)
  if (affectedVersions.size !== value.affectedArtifacts.length) {
    context.addIssue({ code: 'custom', path: ['affectedArtifacts'], message: 'affectedArtifacts must not contain duplicate identities' })
  }
  value.affectedArtifacts.forEach((artifact, index) => {
    if (!knownVersions.has(artifact)) {
      context.addIssue({ code: 'custom', path: ['affectedArtifacts', index], message: 'affectedArtifacts must reference a version carried by this proposal' })
    }
  })
})

export type MarketBrief = z.infer<typeof marketBriefSchema>
export type BuyerSearchStrategy = z.infer<typeof buyerSearchStrategySchema>
export type MarketSignalChangeProposal = z.infer<typeof marketSignalChangeProposalSchema>
