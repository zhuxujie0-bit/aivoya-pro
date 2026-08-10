import { z } from 'zod'

const idSchema = z.string().trim().min(1).max(256)
const textSchema = z.string().trim().min(1).max(1_000)
const versionSchema = z.string().regex(/^[a-z0-9-]+\/\d+\.\d+\.\d+$/)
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
}).strict()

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
  version: versionSchema,
  fingerprint: sha256Schema,
  tenantId: idSchema,
  productId: idSchema,
  productProfileVersion: versionSchema,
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

const queryFamilySchema = z.object({
  type: z.enum(['EXACT', 'SYNONYM', 'HS_CODE', 'CATEGORY', 'REGIONAL']),
  terms: z.array(textSchema).min(1).max(500),
  geographyCodes: z.array(textSchema).max(500),
  language: z.string().trim().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/).optional(),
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
  version: versionSchema,
  fingerprint: sha256Schema,
  tenantId: idSchema,
  productId: idSchema,
  productProfileVersion: versionSchema,
  productProfileFingerprint: sha256Schema,
  marketBriefVersion: versionSchema,
  marketBriefFingerprint: sha256Schema,
  queryFamilies: z.array(queryFamilySchema).min(1).max(1_000),
  inclusionRules: z.array(textSchema).max(500),
  exclusionRules: z.array(textSchema).max(500),
  evidenceRequirements: evidenceRequirementsSchema,
  freshness: freshnessSchema,
  assumptions: z.array(evidenceAwareStatementSchema).max(500),
  evidenceRefs: evidenceRefsSchema,
  budgets: budgetsSchema,
  deduplicationKeys: z.array(z.enum(['CANONICAL_COMPANY_ID', 'DOMAIN', 'PROVIDER_ENTITY_ID', 'NORMALIZED_NAME_COUNTRY'])).min(1).max(20),
}).strict()

export const marketSignalChangeProposalSchema = z.object({
  schemaVersion: z.literal('market-signal-change-proposal/v1'),
  proposalId: idSchema,
  status: z.literal('REVIEW_REQUIRED'),
  tenantId: idSchema,
  productId: idSchema,
  productProfileVersion: versionSchema,
  productProfileFingerprint: sha256Schema,
  marketBriefVersion: versionSchema,
  marketBriefFingerprint: sha256Schema,
  searchStrategyVersion: versionSchema,
  searchStrategyFingerprint: sha256Schema,
  changedAssumption: z.object({
    before: unknownAwareStateSchema,
    after: unknownAwareStateSchema,
    statement: textSchema,
  }).strict(),
  affectedArtifacts: z.array(versionSchema).min(1).max(100),
  evidenceRefs: evidenceRefsSchema,
  uncertainty: textSchema,
  recommendedAction: textSchema,
  observedAt: dateTimeSchema,
}).strict()

export type MarketBrief = z.infer<typeof marketBriefSchema>
export type BuyerSearchStrategy = z.infer<typeof buyerSearchStrategySchema>
export type MarketSignalChangeProposal = z.infer<typeof marketSignalChangeProposalSchema>
