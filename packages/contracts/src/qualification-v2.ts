import { z } from 'zod'

const dateTimeSchema = z.string().datetime({ offset: true })
const boundedScoreSchema = z.number().finite().min(0).max(100)
const ratioSchema = z.number().finite().min(0).max(1)
const evidenceIdSchema = z.string().trim().min(1).max(256)

export const qualificationV2DecisionSchema = z.enum([
  'REJECTED',
  'NEEDS_ENRICHMENT',
  'QUALIFIED_COMPANY',
  'NURTURE',
  'OUTREACH_READY',
  'PRIORITY',
])

export const qualificationV2EvidenceSchema = z.object({
  id: evidenceIdSchema,
  tenantId: z.string().trim().min(1).max(128),
  referenceKind: z.enum(['canonical', 'legacy_scoped']),
  sourceType: z.enum([
    'trade',
    'public_business',
    'public_web',
    'contact_provider',
    'email_verifier',
    'tenant_document',
    'human',
    'interaction_event',
  ]),
  sourceId: z.string().trim().min(1).max(256),
  claim: z.string().trim().min(1).max(10_000),
  capturedAt: dateTimeSchema,
  observedAt: dateTimeSchema.optional(),
  expiresAt: dateTimeSchema.optional(),
  confidence: ratioSchema,
  critical: z.boolean().default(false),
}).strict()

export const qualificationV2SignalSchema = z.object({
  value: ratioSchema,
  evidenceIds: z.array(evidenceIdSchema).max(100),
  explanation: z.string().trim().min(1).max(1_000),
}).strict()

const conflictSchema = z.object({
  field: z.string().trim().min(1).max(128),
  severity: z.enum(['low', 'medium', 'high']),
  resolution: z.enum(['visible', 'needs_enrichment', 'irreconcilable']),
  evidenceIds: z.array(evidenceIdSchema).min(2).max(20),
  explanation: z.string().trim().min(1).max(1_000),
}).strict()

const productFitSignalsSchema = z.object({
  productIdentity: qualificationV2SignalSchema.extend({
    matchType: z.enum(['exact_hs_or_trade', 'verified_family', 'keyword_only', 'none', 'explicit_mismatch']),
  }).strict(),
  technicalCompatibility: qualificationV2SignalSchema,
  applicationCompatibility: qualificationV2SignalSchema,
  buyerArchetype: qualificationV2SignalSchema,
  commercialCompatibility: qualificationV2SignalSchema,
  operationalCompatibility: qualificationV2SignalSchema,
  missingRequiredCapability: z.boolean(),
  excludedBuyerType: z.boolean(),
  explicitProductMismatch: z.boolean(),
}).strict()

const timingSignalsSchema = z.object({
  shipmentRecency: qualificationV2SignalSchema,
  frequencyTrend: qualificationV2SignalSchema,
  replenishmentCadence: qualificationV2SignalSchema,
  sourcingTrigger: qualificationV2SignalSchema,
  supplierChangePotential: qualificationV2SignalSchema,
}).strict()

const identitySignalsSchema = z.object({
  providerIdentifiers: qualificationV2SignalSchema,
  nameAgreement: qualificationV2SignalSchema,
  domainAgreement: qualificationV2SignalSchema,
  phoneAgreement: qualificationV2SignalSchema,
  addressAgreement: qualificationV2SignalSchema,
  geographyAgreement: qualificationV2SignalSchema,
  operatingStatus: qualificationV2SignalSchema,
  websiteOwnership: qualificationV2SignalSchema,
  businessCategory: qualificationV2SignalSchema,
  businessClosed: z.boolean(),
  conflicts: z.array(conflictSchema).max(50),
}).strict()

const contactSignalsSchema = z.object({
  present: z.boolean(),
  purchasingInfluence: qualificationV2SignalSchema,
  seniority: qualificationV2SignalSchema,
  employmentDomainMatch: qualificationV2SignalSchema,
  verifiedReachableChannels: qualificationV2SignalSchema,
  freshness: qualificationV2SignalSchema,
  corroboration: qualificationV2SignalSchema,
}).strict()

const complianceSignalsSchema = z.object({
  suppressed: z.boolean(),
  hardBounce: z.boolean(),
  complaint: z.boolean(),
  prohibitedOutreach: z.boolean(),
  evidenceIds: z.array(evidenceIdSchema).max(100),
}).strict()

export const qualificationV2InputSchema = z.object({
  tenantId: z.string().trim().min(1).max(128),
  companyId: z.string().trim().min(1).max(256),
  productQualificationProfileVersion: z.string().trim().min(1).max(128),
  evaluatedAt: dateTimeSchema,
  evidence: z.array(qualificationV2EvidenceSchema).max(5_000),
  signals: z.object({
    buyerProductFit: productFitSignalsSchema,
    purchaseTiming: timingSignalsSchema,
    companyIdentity: identitySignalsSchema,
    contactConfidence: contactSignalsSchema,
    compliance: complianceSignalsSchema,
  }).strict(),
}).strict()

const componentResultSchema = z.object({
  key: z.string().trim().min(1).max(128),
  score: boundedScoreSchema,
  maxScore: boundedScoreSchema,
  evidenceRefs: z.array(evidenceIdSchema),
  ignoredEvidenceRefs: z.array(evidenceIdSchema),
  explanation: z.string().trim().min(1).max(1_000),
}).strict()

const dimensionResultSchema = z.object({
  score: boundedScoreSchema,
  components: z.array(componentResultSchema).min(1),
  evidenceRefs: z.array(evidenceIdSchema),
  ignoredEvidenceRefs: z.array(evidenceIdSchema),
}).strict()

const hardGateResultSchema = z.object({
  key: z.enum([
    'buyer_product_fit',
    'company_identity',
    'contact_confidence',
    'evidence_confidence',
    'priority_timing',
    'priority_overall',
    'compliance',
    'identity_conflicts',
    'critical_evidence_freshness',
  ]),
  passed: z.boolean(),
  required: z.number().finite().nullable(),
  actual: z.number().finite().nullable(),
  explanation: z.string().trim().min(1).max(1_000),
}).strict()

export const qualificationV2ResultSchema = z.object({
  decision: qualificationV2DecisionSchema,
  scoringModelVersion: z.string().trim().min(1).max(128),
  productQualificationProfileVersion: z.string().trim().min(1).max(128),
  evaluatedAt: dateTimeSchema,
  inputFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  dimensions: z.object({
    buyerProductFit: dimensionResultSchema,
    purchaseTiming: dimensionResultSchema,
    companyIdentity: dimensionResultSchema,
    contactConfidence: dimensionResultSchema,
  }).strict(),
  evidenceConfidence: boundedScoreSchema,
  overall: boundedScoreSchema,
  hardGates: z.array(hardGateResultSchema),
  hardFailureFacts: z.array(z.string().trim().min(1).max(128)),
  conflicts: z.array(conflictSchema),
  supportingEvidenceRefs: z.array(evidenceIdSchema),
  ignoredEvidenceRefs: z.array(evidenceIdSchema),
  reasons: z.array(z.string().trim().min(1).max(1_000)),
  warnings: z.array(z.string().trim().min(1).max(1_000)),
}).strict()

const legacyBuyerIntelligenceScoreSchema = z.object({
  modelVersion: z.string().trim().min(1),
  opportunityScore: boundedScoreSchema,
  confidenceScore: boundedScoreSchema,
  recommendedAction: z.enum(['prioritize', 'verify_first', 'nurture', 'exclude']),
}).strict()

const legacySearchLeadScoreSchema = z.object({
  credibility: boundedScoreSchema,
  maturity: boundedScoreSchema,
  priority: boundedScoreSchema,
  reasons: z.array(z.string()),
}).strict()

const legacyCrmScoreSchema = z.object({
  ruleVersion: z.string().trim().min(1),
  credibility: boundedScoreSchema.nullable(),
  maturity: boundedScoreSchema.nullable(),
  priority: boundedScoreSchema.nullable(),
}).strict()

export const qualificationV2ShadowComparisonSchema = z.object({
  mode: z.literal('READ_ONLY_SHADOW'),
  legacy: z.object({
    buyerIntelligence: legacyBuyerIntelligenceScoreSchema.nullable(),
    searchLead: legacySearchLeadScoreSchema.nullable(),
    crm: legacyCrmScoreSchema.nullable(),
  }).strict(),
  qualificationV2: qualificationV2ResultSchema,
  differences: z.object({
    buyerIntelligenceOverallDelta: z.number().finite().nullable(),
    searchLeadPriorityDelta: z.number().finite().nullable(),
    crmPriorityDelta: z.number().finite().nullable(),
    decisionSummary: z.array(z.string()),
  }).strict(),
  missingEvidenceWarnings: z.array(z.string()),
}).strict()

export type QualificationV2Input = z.infer<typeof qualificationV2InputSchema>
export type QualificationV2Result = z.infer<typeof qualificationV2ResultSchema>
export type QualificationV2Signal = z.infer<typeof qualificationV2SignalSchema>
export type QualificationV2Evidence = z.infer<typeof qualificationV2EvidenceSchema>
export type QualificationV2Decision = z.infer<typeof qualificationV2DecisionSchema>
export type QualificationV2ShadowComparison = z.infer<typeof qualificationV2ShadowComparisonSchema>
