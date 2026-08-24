import { z } from 'zod'
import { cursorPageSchema } from './cursor.js'
import { CompanyRoleSchema, SearchSurfaceSchema } from './lead-search.js'

const dateTimeSchema = z.string().datetime({ offset: true })
const nullableText = (maximum: number) => z.string().trim().min(1).max(maximum).nullable()

export const LeadContactKindSchema = z.enum([
  'email',
  'phone',
  'contact_page',
  'linkedin',
  'facebook',
  'instagram',
  'youtube',
  'x',
  'whatsapp',
  'tiktok',
  'pinterest',
  'xing',
])

export const LeadContactPointSchema = z.object({
  kind: LeadContactKindSchema,
  value: z.string().trim().min(1).max(2_048),
  normalizedValue: z.string().trim().min(1).max(2_048),
  label: z.string().trim().min(1).max(120).optional(),
}).strict()

export const LeadExternalIdentitySchema = z.object({
  provider: z.enum(['google_maps', 'bing_maps']),
  externalId: z.string().trim().min(1).max(512),
}).strict()

export const LeadSourceProviderSchema = z.union([
  SearchSurfaceSchema,
  z.enum(['official_website', 'user_edit']),
])

export const LeadSourcePayloadSchema = z.object({
  sourceId: z.string().uuid(),
  provider: LeadSourceProviderSchema,
  sourceUrl: z.string().url().max(4_096),
  query: z.string().trim().min(1).max(500).optional(),
  pageTitle: z.string().trim().min(1).max(500).optional(),
  collectedAt: dateTimeSchema,
  metadata: z.record(z.string(), z.unknown()).optional(),
}).strict()

export const LeadEvidenceFieldSchema = z.enum([
  'displayName',
  'legalName',
  'companyRoles',
  'description',
  'primaryDomain',
  'websiteUrl',
  'country',
  'region',
  'city',
  'address',
  'latitude',
  'longitude',
  'email',
  'phone',
  'contactPage',
  'socialLink',
  'mapCategory',
  'rating',
  'reviewCount',
  'externalIdentity',
  'relevanceReason',
  'confidence',
])

export const LeadEvidenceMethodSchema = z.enum([
  'visible_text',
  'mailto',
  'tel',
  'link',
  'structured_data',
  'map_field',
  'search_snippet',
  'ai_classification',
  'user_edit',
])

export const LeadEvidencePayloadSchema = z.object({
  field: LeadEvidenceFieldSchema,
  value: z.string().min(1).max(4_096),
  sourceUrl: z.string().url().max(4_096),
  pageTitle: z.string().trim().min(1).max(500),
  collectedAt: dateTimeSchema,
  method: LeadEvidenceMethodSchema,
  excerpt: z.string().trim().min(1).max(500),
}).strict()

export const LeadCandidatePayloadSchema = z.object({
  candidateId: z.string().uuid(),
  displayName: z.string().trim().min(1).max(240),
  legalName: z.string().trim().min(1).max(240).optional(),
  companyRoles: z.array(CompanyRoleSchema.exclude(['all'])).min(1).max(8),
  description: z.string().trim().min(1).max(4_000).optional(),
  primaryDomain: z.string().trim().toLowerCase().min(1).max(253).optional(),
  websiteUrl: z.string().url().max(4_096).optional(),
  country: z.string().trim().min(1).max(80).optional(),
  region: z.string().trim().min(1).max(120).optional(),
  city: z.string().trim().min(1).max(120).optional(),
  address: z.string().trim().min(1).max(2_000).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  contacts: z.array(LeadContactPointSchema).max(100),
  externalIdentities: z.array(LeadExternalIdentitySchema).max(20),
  sources: z.array(LeadSourcePayloadSchema).max(100),
  evidence: z.array(LeadEvidencePayloadSchema).max(200),
  relevanceReason: z.string().trim().min(1).max(1_000).optional(),
  confidence: z.number().min(0).max(1),
}).strict().superRefine((candidate, context) => {
  const coordinateCount = Number(candidate.latitude !== undefined) + Number(candidate.longitude !== undefined)
  if (coordinateCount === 1) {
    context.addIssue({ code: 'custom', message: 'Latitude and longitude must be supplied together', path: ['latitude'] })
  }
  for (const [path, values] of [
    ['companyRoles', candidate.companyRoles],
    ['contacts', candidate.contacts.map(({ kind, normalizedValue }) => `${kind}:${normalizedValue}`)],
    ['externalIdentities', candidate.externalIdentities.map(({ provider, externalId }) => `${provider}:${externalId}`)],
    ['sources', candidate.sources.map(({ sourceId }) => sourceId)],
  ] as const) {
    if (new Set(values).size !== values.length) {
      context.addIssue({ code: 'custom', message: `${path} must be unique`, path: [path] })
    }
  }
})

export const LeadImportDispositionSchema = z.enum([
  'create',
  'enrich',
  'unchanged',
  'conflict',
  'invalid',
  'forbidden',
])

export const LeadConflictResolutionSchema = z.enum(['keep_aivoya', 'use_incoming'])

export const LeadImportConflictSchema = z.object({
  field: LeadEvidenceFieldSchema,
  existingValue: z.string().max(4_096).nullable(),
  incomingValue: z.string().max(4_096).nullable(),
  manuallyEdited: z.boolean(),
  defaultResolution: z.literal('keep_aivoya'),
}).strict()

export const LeadImportPreviewRequestSchema = z.object({
  clientBatchId: z.string().uuid(),
  candidates: z.array(LeadCandidatePayloadSchema).min(1).max(500),
}).strict().refine(({ candidates }) => new Set(candidates.map(({ candidateId }) => candidateId)).size === candidates.length, {
  message: 'Candidate ids must be unique',
  path: ['candidates'],
})

export const LeadImportPreviewItemSchema = z.object({
  candidateId: z.string().uuid(),
  disposition: LeadImportDispositionSchema,
  matchLeadId: z.string().uuid().nullable(),
  conflicts: z.array(LeadImportConflictSchema).max(100),
  errors: z.array(z.string().min(1).max(500)).max(100),
}).strict()

const importSummaryShape = {
  create: z.number().int().nonnegative(),
  enrich: z.number().int().nonnegative(),
  unchanged: z.number().int().nonnegative(),
  conflict: z.number().int().nonnegative(),
  invalid: z.number().int().nonnegative(),
  forbidden: z.number().int().nonnegative(),
} as const

export const LeadImportPreviewResponseSchema = z.object({
  batchId: z.string().uuid(),
  clientBatchId: z.string().uuid(),
  expiresAt: dateTimeSchema,
  items: z.array(LeadImportPreviewItemSchema).min(1).max(500),
  summary: z.object(importSummaryShape).strict(),
}).strict()

export const LeadImportResolutionSchema = z.object({
  candidateId: z.string().uuid(),
  field: LeadEvidenceFieldSchema,
  resolution: LeadConflictResolutionSchema,
}).strict()

export const LeadImportCommitRequestSchema = z.object({
  resolutions: z.array(LeadImportResolutionSchema).max(50_000),
}).strict().refine(({ resolutions }) => {
  const keys = resolutions.map(({ candidateId, field }) => `${candidateId}:${field}`)
  return new Set(keys).size === keys.length
}, { message: 'Each candidate field may be resolved only once', path: ['resolutions'] })

export const LeadImportCommitItemSchema = z.object({
  candidateId: z.string().uuid(),
  disposition: LeadImportDispositionSchema,
  leadId: z.string().uuid().nullable(),
  webUrl: z.string().url().nullable(),
  errors: z.array(z.string().min(1).max(500)).max(100),
}).strict()

export const LeadImportCommitResponseSchema = z.object({
  batchId: z.string().uuid(),
  completedAt: dateTimeSchema,
  items: z.array(LeadImportCommitItemSchema).min(1).max(500),
  summary: z.object({
    created: z.number().int().nonnegative(),
    enriched: z.number().int().nonnegative(),
    unchanged: z.number().int().nonnegative(),
    conflicted: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
  }).strict(),
}).strict()

export const LeadListQuerySchema = z.object({
  cursor: z.string().min(1).max(2_048).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict()

export const LeadListItemSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string().min(1).max(240),
  companyRoles: z.array(CompanyRoleSchema.exclude(['all'])).max(8),
  primaryDomain: nullableText(253),
  websiteUrl: z.string().url().max(4_096).nullable(),
  country: nullableText(80),
  region: nullableText(120),
  city: nullableText(120),
  contactCount: z.number().int().nonnegative(),
  sourceCount: z.number().int().nonnegative(),
  evidenceCount: z.number().int().nonnegative(),
  updatedAt: dateTimeSchema,
}).strict()

export const LeadListResponseSchema = cursorPageSchema(LeadListItemSchema)

export const LeadDetailSchema = LeadListItemSchema.extend({
  legalName: nullableText(240),
  description: nullableText(4_000),
  address: nullableText(2_000),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  contacts: z.array(LeadContactPointSchema).max(100),
  externalIdentities: z.array(LeadExternalIdentitySchema).max(20),
  sources: z.array(LeadSourcePayloadSchema).max(500),
  evidence: z.array(LeadEvidencePayloadSchema).max(1_000),
  manualFields: z.array(LeadEvidenceFieldSchema).max(100),
  createdAt: dateTimeSchema,
}).strict()

export type LeadContactKind = z.infer<typeof LeadContactKindSchema>
export type LeadContactPoint = z.infer<typeof LeadContactPointSchema>
export type LeadSourcePayload = z.infer<typeof LeadSourcePayloadSchema>
export type LeadEvidencePayload = z.infer<typeof LeadEvidencePayloadSchema>
export type LeadCandidatePayload = z.infer<typeof LeadCandidatePayloadSchema>
export type LeadImportDisposition = z.infer<typeof LeadImportDispositionSchema>
export type LeadImportPreviewRequest = z.infer<typeof LeadImportPreviewRequestSchema>
export type LeadImportPreviewResponse = z.infer<typeof LeadImportPreviewResponseSchema>
export type LeadImportCommitRequest = z.infer<typeof LeadImportCommitRequestSchema>
export type LeadImportCommitResponse = z.infer<typeof LeadImportCommitResponseSchema>
export type LeadListQuery = z.infer<typeof LeadListQuerySchema>
export type LeadListResponse = z.infer<typeof LeadListResponseSchema>
export type LeadDetail = z.infer<typeof LeadDetailSchema>

