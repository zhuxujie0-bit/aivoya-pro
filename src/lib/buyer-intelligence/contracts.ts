import { z } from "zod"

const nonEmptyString = z.string().trim().min(1)
const score100 = z.number().min(0).max(100)
const confidence = z.number().min(0).max(1)
const percentage = z.number().min(0).max(1)
const nonNegativeInt = z.number().int().min(0)
const nonNegativeCredits = z.number().min(0)
const hsCode = z.string().trim().regex(/^\d{2,10}$/)

export const PROFILE_FIELD_STATUS_VALUES = [
  "confirmed",
  "extracted",
  "inferred",
  "missing",
  "user_edited",
] as const

export const BuyerTypeSchema = z.enum([
  "brand",
  "distributor",
  "retailer",
  "wholesaler",
  "manufacturer",
  "importer",
  "ecommerce",
  "hospitality",
  "government",
  "unknown",
])
export type BuyerType = z.infer<typeof BuyerTypeSchema>

const fieldMeta = {
  confidence: confidence.optional(),
  evidenceIds: z.array(nonEmptyString).default([]),
  updatedAt: z.string().datetime({ offset: true }).optional(),
}

const missingField = z.object({
  status: z.literal("missing"),
  note: nonEmptyString.optional(),
  evidenceIds: z.array(nonEmptyString).default([]),
}).strict()

const valuedField = <Schema extends z.ZodType>(status: Exclude<(typeof PROFILE_FIELD_STATUS_VALUES)[number], "missing">, value: Schema) =>
  z.object({
    status: z.literal(status),
    value,
    ...fieldMeta,
  }).strict()

const profileField = <Schema extends z.ZodType>(value: Schema) =>
  z.discriminatedUnion("status", [
    missingField,
    valuedField("confirmed", value),
    valuedField("extracted", value),
    valuedField("inferred", value),
    valuedField("user_edited", value),
  ])

const textField = profileField(nonEmptyString)
const urlField = profileField(z.string().url())
const textArrayField = profileField(z.array(nonEmptyString).min(1))
const hsCodeArrayField = profileField(z.array(hsCode).min(1))
const booleanField = profileField(z.boolean())
const buyerTypeField = profileField(BuyerTypeSchema)
const buyerTypeArrayField = profileField(z.array(BuyerTypeSchema).min(1))

export const FactoryProductProfileSchema = z.object({
  companyName: textField.optional(),
  website: urlField.optional(),
  productNames: textArrayField.optional(),
  productDescriptions: textArrayField.optional(),
  productPhotos: profileField(z.array(z.object({
    url: z.string().url(),
    alt: nonEmptyString.optional(),
  }).strict()).min(1)).optional(),
  hsCodes: hsCodeArrayField.optional(),
  synonyms: textArrayField.optional(),
  materials: textArrayField.optional(),
  processes: textArrayField.optional(),
  certifications: textArrayField.optional(),
  moq: textField.optional(),
  capacity: textField.optional(),
  orderSize: textField.optional(),
  exportMarkets: textArrayField.optional(),
  customerTypes: buyerTypeArrayField.optional(),
  oem: booleanField.optional(),
  odm: booleanField.optional(),
  targetCountry: textField.optional(),
  targetBuyerType: buyerTypeField.optional(),
}).strict()
export type FactoryProductProfile = z.infer<typeof FactoryProductProfileSchema>

export const BuyerSearchInputSchema = z.object({
  productKeyword: nonEmptyString,
  synonyms: z.array(nonEmptyString).default([]),
  hsCode: hsCode.optional(),
  targetCountry: nonEmptyString.optional(),
  targetUsState: nonEmptyString.optional(),
  buyerType: BuyerTypeSchema.optional(),
  shipmentRecency: z.enum(["last_3_months", "last_6_months", "last_12_months", "last_24_months", "any"]).optional(),
  minimumShipmentFrequency: nonNegativeInt.optional(),
  chinaSourcingRequirement: z.enum(["required", "preferred", "not_required", "exclude"]).optional(),
  supplierConcentrationThreshold: percentage.optional(),
  companySizePreference: z.enum(["any", "small", "mid_market", "enterprise"]).optional(),
  excludedTerms: z.array(nonEmptyString).default([]),
}).strict()
export type BuyerSearchInput = z.infer<typeof BuyerSearchInputSchema>

export const SourceModeSchema = z.enum(["mock", "cached", "live", "manual"])
export type SourceMode = z.infer<typeof SourceModeSchema>

export const ProviderQueryPackageSchema = z.object({
  provider: nonEmptyString,
  query: nonEmptyString,
  filters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])).optional(),
  sourceMode: SourceModeSchema.optional(),
}).strict()

export const SearchStrategySchema = z.object({
  exactProductQuery: ProviderQueryPackageSchema,
  synonymQueries: z.array(ProviderQueryPackageSchema).default([]),
  hsCodeQueries: z.array(ProviderQueryPackageSchema).default([]),
  broaderCategoryQueries: z.array(ProviderQueryPackageSchema).default([]),
  providerCallEstimate: nonNegativeInt,
  creditEstimate: nonNegativeCredits,
  cachedCallCount: nonNegativeInt.default(0),
  newCallCount: nonNegativeInt.default(0),
}).strict().superRefine((strategy, ctx) => {
  if (strategy.cachedCallCount + strategy.newCallCount !== strategy.providerCallEstimate) {
    ctx.addIssue({
      code: "custom",
      message: "cachedCallCount plus newCallCount must equal providerCallEstimate",
      path: ["providerCallEstimate"],
    })
  }
})
export type SearchStrategy = z.infer<typeof SearchStrategySchema>

export const SEARCH_JOB_STAGE_VALUES = [
  "product_profile",
  "ai_strategy",
  "trade_records",
  "normalize_dedupe",
  "google_verification",
  "apollo_contacts",
  "ai_recommendations",
] as const
export const SearchJobStageSchema = z.enum(SEARCH_JOB_STAGE_VALUES)

export const SEARCH_STAGE_STATUS_VALUES = [
  "pending",
  "running",
  "completed",
  "failed",
  "skipped",
  "canceled",
] as const
export const SearchStageStatusSchema = z.enum(SEARCH_STAGE_STATUS_VALUES)

export const SearchJobProgressSchema = z.object({
  jobId: nonEmptyString,
  stage: SearchJobStageSchema,
  status: SearchStageStatusSchema,
  completedStageCount: nonNegativeInt,
  totalStageCount: z.number().int().positive().default(SEARCH_JOB_STAGE_VALUES.length),
  percent: z.number().min(0).max(100).optional(),
  message: nonEmptyString.optional(),
}).strict()

export const EvidenceClaimSchema = z.object({
  id: nonEmptyString.optional(),
  claim: nonEmptyString,
  source: z.enum([
    "trade_record",
    "company_website",
    "google_result",
    "apollo_contact",
    "linkedin_profile",
    "user_input",
    "ai_inference",
    "manual_review",
  ]),
  sourceRecordId: nonEmptyString.optional(),
  observedAt: z.string().datetime({ offset: true }).optional(),
  confidence,
  assessment: z.enum(["confirmed", "inferred"]),
  rawExcerpt: nonEmptyString.optional(),
}).strict()
export type EvidenceClaim = z.infer<typeof EvidenceClaimSchema>

export const LocationSchema = z.object({
  country: nonEmptyString,
  state: nonEmptyString.optional(),
  region: nonEmptyString.optional(),
  city: nonEmptyString.optional(),
  postalCode: nonEmptyString.optional(),
}).strict()

export const NormalizedBuyerResultSchema = z.object({
  id: nonEmptyString.optional(),
  externalIds: z.record(z.string(), nonEmptyString).optional(),
  name: nonEmptyString,
  legalAliases: z.array(nonEmptyString).default([]),
  domain: nonEmptyString.optional(),
  location: LocationSchema,
  buyerType: BuyerTypeSchema,
  productMatch: z.object({
    score: score100,
    matchedKeywords: z.array(nonEmptyString).default([]),
    matchedHsCodes: z.array(hsCode).default([]),
    method: z.enum(["keyword", "synonym", "hs_code", "category", "manual"]).optional(),
    explanation: nonEmptyString.optional(),
  }).strict(),
  latestShipment: z.object({
    observedAt: z.string().datetime({ offset: true }),
    originCountry: nonEmptyString.optional(),
    productDescription: nonEmptyString.optional(),
    hsCode: hsCode.optional(),
    sourceRecordId: nonEmptyString.optional(),
  }).strict().optional(),
  shipmentFrequency: z.object({
    period: z.enum(["last_3_months", "last_6_months", "last_12_months", "last_24_months"]),
    shipmentCount: nonNegativeInt,
    averagePerMonth: z.number().min(0).optional(),
  }).strict(),
  shipmentTrend: z.enum(["increasing", "steady", "declining", "new", "unknown"]),
  chinaSourcing: z.object({
    status: z.enum(["confirmed", "inferred", "not_found", "unknown"]),
    shipmentCount: nonNegativeInt.optional(),
    share: percentage.optional(),
  }).strict(),
  supplierCount: nonNegativeInt,
  supplierConcentration: percentage,
  topProducts: z.array(nonEmptyString).default([]),
  topHsCodes: z.array(hsCode).default([]),
  opportunityScore: score100,
  confidence,
  reasons: z.array(nonEmptyString).default([]),
  source: z.object({
    provider: nonEmptyString,
    recordIds: z.array(nonEmptyString).default([]),
    searchId: nonEmptyString.optional(),
  }).strict(),
  freshness: z.object({
    status: z.enum(["fresh", "aging", "stale", "unknown"]),
    latestObservedAt: z.string().datetime({ offset: true }).optional(),
    refreshedAt: z.string().datetime({ offset: true }).optional(),
  }).strict(),
  sourceMode: SourceModeSchema,
  evidence: z.array(EvidenceClaimSchema).default([]),
}).strict()
export type NormalizedBuyerResult = z.infer<typeof NormalizedBuyerResultSchema>

export const PROVIDER_OPERATION_VALUES = [
  "trade_search",
  "company_profile",
  "company_verification",
  "contact_enrichment",
  "google_query",
  "apollo_enrichment",
  "linkedin_query",
] as const
export const ProviderOperationSchema = z.enum(PROVIDER_OPERATION_VALUES)

const providerUsageBase = z.object({
  providerId: nonEmptyString,
  operation: ProviderOperationSchema,
  credits: nonNegativeCredits,
  totalCallCount: nonNegativeInt,
  cachedCallCount: nonNegativeInt.default(0),
  newCallCount: nonNegativeInt.default(0),
  notes: z.array(nonEmptyString).default([]),
}).strict().superRefine((usage, ctx) => {
  if (usage.cachedCallCount + usage.newCallCount !== usage.totalCallCount) {
    ctx.addIssue({
      code: "custom",
      message: "cachedCallCount plus newCallCount must equal totalCallCount",
      path: ["totalCallCount"],
    })
  }
})

export const ProviderUsageEstimateSchema = providerUsageBase.extend({
  estimated: z.literal(true),
})
export type ProviderUsageEstimate = z.infer<typeof ProviderUsageEstimateSchema>

export const ProviderUsageRecordSchema = providerUsageBase.extend({
  estimated: z.literal(false),
  recordedAt: z.string().datetime({ offset: true }),
  requestId: nonEmptyString.optional(),
  searchJobId: nonEmptyString.optional(),
})
export type ProviderUsageRecord = z.infer<typeof ProviderUsageRecordSchema>

export const PROVIDER_ERROR_CATEGORY_VALUES = [
  "missing_config",
  "authentication_failed",
  "authorization_failed",
  "validation_failed",
  "rate_limited",
  "credit_exhausted",
  "provider_unavailable",
  "timeout",
  "malformed_response",
  "record_not_found",
  "duplicate_request",
  "cancelled_request",
  "unknown_provider_error",
] as const
export const ProviderErrorCategorySchema = z.enum(PROVIDER_ERROR_CATEGORY_VALUES)
export type ProviderErrorCategory = z.infer<typeof ProviderErrorCategorySchema>

const nonRetryableErrors = new Set<ProviderErrorCategory>([
  "missing_config",
  "authentication_failed",
  "authorization_failed",
  "validation_failed",
  "credit_exhausted",
  "record_not_found",
  "duplicate_request",
  "cancelled_request",
])

export const ProviderErrorSchema = z.object({
  category: ProviderErrorCategorySchema,
  providerId: nonEmptyString,
  message: nonEmptyString,
  retryable: z.boolean(),
  statusCode: z.number().int().min(100).max(599).optional(),
  requestId: nonEmptyString.optional(),
}).strict().superRefine((error, ctx) => {
  if (error.retryable && nonRetryableErrors.has(error.category)) {
    ctx.addIssue({
      code: "custom",
      message: `${error.category} is not retryable`,
      path: ["retryable"],
    })
  }
})

export const ProviderStatusSchema = z.object({
  providerId: nonEmptyString,
  providerType: z.enum(["trade_data", "company_verification", "contact_enrichment"]),
  mode: z.enum(["manual", "connected", "mock"]),
  health: z.enum(["available", "degraded", "unavailable", "not_configured"]),
  hasCredentials: z.boolean(),
  supportsLiveCalls: z.boolean(),
  checkedAt: z.string().datetime({ offset: true }).optional(),
  message: nonEmptyString.optional(),
}).strict()
export type ProviderStatus = z.infer<typeof ProviderStatusSchema>

export const ApolloEnrichmentPackageSchema = z.object({
  mode: z.enum(["manual", "connected"]),
  companyName: nonEmptyString,
  domain: nonEmptyString.optional(),
  targetTitles: z.array(nonEmptyString).default([]),
  targetDepartments: z.array(nonEmptyString).default([]),
  targetCountry: nonEmptyString.optional(),
  evidenceIds: z.array(nonEmptyString).default([]),
}).strict()

export const GoogleCompanyQueryPackageSchema = z.object({
  mode: z.enum(["manual", "connected"]),
  query: nonEmptyString,
  companyName: nonEmptyString,
  domain: nonEmptyString.optional(),
  targetCountry: nonEmptyString.optional(),
  targetUsState: nonEmptyString.optional(),
  productKeywords: z.array(nonEmptyString).default([]),
}).strict()

export const LinkedInQueryPackageSchema = z.object({
  mode: z.enum(["manual", "connected"]),
  query: nonEmptyString,
  companyName: nonEmptyString,
  domain: nonEmptyString.optional(),
  targetBuyerType: BuyerTypeSchema.optional(),
  targetTitles: z.array(nonEmptyString).default([]),
  targetCountry: nonEmptyString.optional(),
}).strict()

export const LeadScoreSnapshotSchema = z.object({
  opportunityScore: score100,
  confidence,
  reasons: z.array(nonEmptyString).default([]),
}).strict()

export const LeadHandoffPayloadSchema = z.object({
  leadId: nonEmptyString.optional(),
  searchJobId: nonEmptyString,
  buyer: NormalizedBuyerResultSchema,
  evidence: z.array(EvidenceClaimSchema).min(1),
  score: LeadScoreSnapshotSchema,
  handoffMode: z.enum(["manual", "connected"]),
  providerUsageRecords: z.array(ProviderUsageRecordSchema).default([]),
}).strict().superRefine((payload, ctx) => {
  if (payload.score.opportunityScore !== payload.buyer.opportunityScore) {
    ctx.addIssue({
      code: "custom",
      message: "Lead handoff score must preserve buyer opportunity score",
      path: ["score", "opportunityScore"],
    })
  }
  if (payload.score.confidence !== payload.buyer.confidence) {
    ctx.addIssue({
      code: "custom",
      message: "Lead handoff score must preserve buyer confidence",
      path: ["score", "confidence"],
    })
  }
})
export type LeadHandoffPayload = z.infer<typeof LeadHandoffPayloadSchema>

export type TradeBuyerSearchInput = z.infer<typeof BuyerSearchInputSchema> & {
  searchJobId?: string
  strategy?: SearchStrategy
  maxResults?: number
}

export interface ProviderContext {
  readonly tenantId: string
  readonly actorId?: string
  readonly requestId?: string
  readonly idempotencyKey?: string
  readonly sourceMode?: SourceMode
}

export interface TradeDataProvider {
  searchBuyers(input: TradeBuyerSearchInput, context: ProviderContext): Promise<{
    providerId: string
    sourceMode: SourceMode
    usage: ProviderUsageRecord
    buyers: NormalizedBuyerResult[]
    warnings: string[]
  }>
  getStatus(): Promise<ProviderStatus>
  estimateUsage(input: TradeBuyerSearchInput): ProviderUsageEstimate
}
