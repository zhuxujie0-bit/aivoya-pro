import { z } from 'zod'

import {
  agentDateTimeSchema,
  agentEvidenceRefSchema,
  agentOpaqueVersionSchema,
  agentRunContextSchema,
  agentSha256Schema,
  agentSkillInputSchema,
  agentSkillResultSchema,
  computeAgentCanonicalFingerprint,
  fromAgentSkillInputManifest,
  fromAgentSkillResultManifest,
  toAgentSkillInputManifest,
  toAgentSkillResultManifest,
  type AgentEvidenceRef,
} from './agent-runtime.js'
import {
  canonicalCandidateCompanySchema,
  discoveryEvidenceReferenceSchema,
} from './candidate-company.js'
import {
  lieyingCandidateArtifactIdentitySchema,
} from './lieying-runtime.js'

/**
 * Provider-neutral Lieying P2 contracts. These schemas deliberately model
 * normalized response receipts rather than a provider SDK payload. They are
 * consumed by the pure core and the File adapter only; no provider, worker,
 * dispatcher, CRM, or send authority is represented here.
 */

export const LIEYING_DISCOVER_BUYERS_SKILL_ID = 'lieying/discover-buyers' as const
export const LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID = 'lieying/enrich-buyer-contacts' as const
export const LIEYING_DISCOVER_ENRICH_MODULE_VERSION = 'lieying-discover-enrich-portable/1' as const
export const LIEYING_DISCOVER_ENRICH_CONTRACT_VERSION = 'lieying-discover-enrich/1' as const

export const LIEYING_CANDIDATE_COMPANY_SET_SCHEMA_VERSION = 'candidate-company-set/v1' as const
export const LIEYING_ENRICHED_CONTACT_SET_SCHEMA_VERSION = 'enriched-contact-set/v1' as const
export const LIEYING_BUYER_SEARCH_RESPONSE_SCHEMA_VERSION = 'lieying-buyer-search-response/v1' as const
export const LIEYING_CONTACT_ENRICHMENT_RESPONSE_SCHEMA_VERSION = 'lieying-contact-enrichment-response/v1' as const

const idSchema = z.string().trim().min(1).max(256)
const textSchema = z.string().trim().min(1).max(2_000)
const versionSchema = agentOpaqueVersionSchema
const sha256Schema = agentSha256Schema
const dateTimeSchema = agentDateTimeSchema

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function assertSortedUnique(ids: readonly string[], ctx: z.RefinementCtx, path: (string | number)[]): void {
  const seen = new Set<string>()
  ids.forEach((id, index) => {
    if (seen.has(id)) ctx.addIssue({ code: 'custom', path: [...path, index], message: 'IDs must be unique' })
    if (index > 0 && compareUtf16(ids[index - 1]!, id) >= 0) {
      ctx.addIssue({ code: 'custom', path: [...path, index], message: 'IDs must be strictly sorted by UTF-16 code units' })
    }
    seen.add(id)
  })
}

const sortedIdsSchema = (min = 0, max = 500) => z.array(idSchema).min(min).max(max)
  .superRefine((ids, ctx) => assertSortedUnique(ids, ctx, []))

const fullArtifactIdentitySchema = z.object({
  artifactId: idSchema,
  artifactType: idSchema,
  schemaVersion: versionSchema,
  version: versionSchema,
  fingerprint: sha256Schema,
  contentFingerprint: sha256Schema,
  tenantId: z.string().uuid(),
  entityId: idSchema,
}).strict()

export const lieyingStrategyArtifactIdentitySchema = fullArtifactIdentitySchema.extend({
  artifactType: z.literal('buyer_search_strategy'),
  schemaVersion: z.literal('buyer-search-strategy/v1'),
}).strict()
export type LieyingStrategyArtifactIdentity = z.infer<typeof lieyingStrategyArtifactIdentitySchema>

export const lieyingVerifiedCompanyIdentityArtifactIdentitySchema = fullArtifactIdentitySchema.extend({
  artifactType: z.literal('verified_company_identity'),
  schemaVersion: z.literal('verified-company-identity/v1'),
  evidenceIds: sortedIdsSchema(1, 100),
}).strict()
export type LieyingVerifiedCompanyIdentityArtifactIdentity = z.infer<typeof lieyingVerifiedCompanyIdentityArtifactIdentitySchema>

const providerBudgetSchema = z.object({
  maxProviderCalls: z.number().int().positive().max(100_000),
  maxResults: z.number().int().positive().max(1_000_000),
  maxCredits: z.number().int().nonnegative().max(100_000_000),
}).strict()

const usageReceiptSchema = z.object({
  providerCalls: z.number().int().nonnegative().max(100_000),
  resultCount: z.number().int().nonnegative().max(1_000_000),
  credits: z.number().int().nonnegative().max(100_000_000),
  state: z.enum(['OK', 'PARTIAL', 'CHALLENGED', 'RATE_LIMITED']),
}).strict()

const licenseReceiptSchema = z.object({
  state: z.enum(['ALLOWED', 'RESTRICTED', 'UNKNOWN']),
  policyVersion: versionSchema,
  note: textSchema.optional(),
}).strict()

const responseAdapterSchema = z.object({
  adapterId: idSchema,
  adapterVersion: versionSchema,
}).strict()

const requestBindingSchema = z.object({
  tenantId: z.string().uuid(),
  providerId: idSchema,
  providerRequestId: idSchema,
  requestFingerprint: sha256Schema,
  requestedAt: dateTimeSchema,
  idempotencyKey: idSchema,
}).strict()

/**
 * Caller-declared expected identity of one normalized provider response. The
 * adapter binds every normalized response to this expectation exactly; a
 * re-signed or re-issued request for the same strategy/company fails closed.
 */
export const lieyingExpectedResponseIdentitySchema = z.object({
  fixtureId: idSchema,
  adapterId: idSchema,
  adapterVersion: versionSchema,
  policyVersion: versionSchema,
  providerId: idSchema,
  providerRequestId: idSchema,
  requestFingerprint: sha256Schema,
  requestedAt: dateTimeSchema,
  idempotencyKey: idSchema,
}).strict()
export type LieyingExpectedResponseIdentity = z.infer<typeof lieyingExpectedResponseIdentitySchema>

export const lieyingExpectedEnrichmentResponseIdentitySchema = lieyingExpectedResponseIdentitySchema.extend({
  strategyVersion: versionSchema,
  strategyFingerprint: sha256Schema,
}).strict()
export type LieyingExpectedEnrichmentResponseIdentity = z.infer<typeof lieyingExpectedEnrichmentResponseIdentitySchema>

const normalizedResponseBaseSchema = z.object({
  responseFingerprint: sha256Schema,
  tenantId: z.string().uuid(),
  adapter: responseAdapterSchema,
  request: requestBindingSchema,
  strategyVersion: versionSchema,
  strategyFingerprint: sha256Schema,
  capturedAt: dateTimeSchema,
  expiresAt: dateTimeSchema.optional(),
  license: licenseReceiptSchema,
  usage: usageReceiptSchema,
  evidenceRefs: z.array(agentEvidenceRefSchema).max(100),
}).strict().superRefine((response, ctx) => {
  if (response.request.tenantId !== response.tenantId) {
    ctx.addIssue({ code: 'custom', path: ['request', 'tenantId'], message: 'request tenant must match response tenant' })
  }
  if (response.expiresAt && Date.parse(response.expiresAt) < Date.parse(response.capturedAt)) {
    ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'expiresAt must not precede capturedAt' })
  }
  const ids = response.evidenceRefs.map(({ id }) => id)
  const unique = [...new Set(ids)].sort(compareUtf16)
  if (unique.length !== ids.length || unique.some((id, index) => id !== ids[index])) {
    ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'response evidenceRefs must be sorted and unique' })
  }
  response.evidenceRefs.forEach((ref, index) => {
    if (ref.tenantId !== response.tenantId) {
      ctx.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'tenantId'], message: 'cross-tenant response evidence' })
    }
  })
})

const candidateEvidenceReferenceSchema = discoveryEvidenceReferenceSchema

export const lieyingBuyerSearchResponseSchema = normalizedResponseBaseSchema.extend({
  schemaVersion: z.literal(LIEYING_BUYER_SEARCH_RESPONSE_SCHEMA_VERSION),
  responseId: idSchema,
  status: z.enum(['COMPLETED', 'PARTIAL', 'EMPTY', 'CHALLENGED', 'RATE_LIMITED']),
  discoveryRunId: z.string().trim().min(1).max(256),
  candidates: z.array(canonicalCandidateCompanySchema).max(10_000),
  candidateEvidenceRefs: z.array(candidateEvidenceReferenceSchema).max(10_000),
}).strict().superRefine((response, ctx) => {
  const candidateIds = new Set<string>()
  response.candidates.forEach((candidate, index) => {
    if (candidate.tenantId !== response.tenantId) {
      ctx.addIssue({ code: 'custom', path: ['candidates', index, 'tenantId'], message: 'cross-tenant candidate' })
    }
    if (candidate.discoveryRunId !== response.discoveryRunId) {
      ctx.addIssue({ code: 'custom', path: ['candidates', index, 'discoveryRunId'], message: 'candidate discovery run mismatch' })
    }
    if (candidateIds.has(candidate.id)) {
      ctx.addIssue({ code: 'custom', path: ['candidates', index, 'id'], message: 'duplicate candidate id' })
    }
    candidateIds.add(candidate.id)
    candidate.provenance.evidenceRefs.forEach((reference) => {
      if (!response.candidateEvidenceRefs.some((candidateRef) => candidateRef.tenantId === reference.tenantId && candidateRef.rawEvidenceId === reference.rawEvidenceId)) {
        ctx.addIssue({ code: 'custom', path: ['candidateEvidenceRefs'], message: 'candidate evidence is not closed by response' })
      }
    })
  })
})
export type LieyingBuyerSearchResponse = z.infer<typeof lieyingBuyerSearchResponseSchema>

const contactRoleSchema = z.enum(['purchasing', 'sourcing', 'supply_chain', 'category', 'engineering', 'owner', 'other'])
const currentnessSchema = z.enum(['CURRENT', 'UNKNOWN', 'STALE', 'CONTRADICTED'])
const channelTypeSchema = z.enum(['email', 'phone', 'linkedin', 'website'])
const channelReachabilitySchema = z.object({
  type: channelTypeSchema,
  addressFingerprint: sha256Schema.optional(),
  state: currentnessSchema,
  verified: z.boolean(),
  evidenceIds: sortedIdsSchema(0, 100),
}).strict().superRefine((channel, ctx) => {
  if (channel.verified && channel.evidenceIds.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['evidenceIds'], message: 'verified channel requires evidence' })
  }
})

export const lieyingNormalizedContactSchema = z.object({
  contactId: idSchema,
  providerContactId: idSchema,
  displayName: textSchema,
  title: textSchema,
  role: contactRoleSchema,
  employerState: currentnessSchema,
  employerCompanyId: idSchema,
  employerDomain: z.string().trim().min(1).max(253).optional(),
  channels: z.array(channelReachabilitySchema).max(10),
  evidenceIds: sortedIdsSchema(1, 100),
  warnings: z.array(textSchema).max(50),
}).strict().superRefine((contact, ctx) => {
  if (contact.employerState === 'CURRENT' && contact.evidenceIds.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['evidenceIds'], message: 'current employer requires evidence' })
  }
  const channelEvidence = new Set(contact.channels.flatMap((channel) => channel.evidenceIds))
  contact.channels.forEach((channel, index) => {
    channel.evidenceIds.forEach((id) => {
      if (!contact.evidenceIds.includes(id)) {
        ctx.addIssue({ code: 'custom', path: ['channels', index, 'evidenceIds'], message: 'channel evidence must close over contact evidence' })
      }
    })
  })
  void channelEvidence
})
export type LieyingNormalizedContact = z.infer<typeof lieyingNormalizedContactSchema>

export const lieyingContactEnrichmentResponseSchema = normalizedResponseBaseSchema.extend({
  schemaVersion: z.literal(LIEYING_CONTACT_ENRICHMENT_RESPONSE_SCHEMA_VERSION),
  responseId: idSchema,
  status: z.enum(['COMPLETED', 'PARTIAL', 'EMPTY', 'CHALLENGED', 'RATE_LIMITED']),
  verifiedCompanyId: idSchema,
  verifiedCompanyFingerprint: sha256Schema,
  companyDomain: z.string().trim().min(1).max(253).optional(),
  contacts: z.array(lieyingNormalizedContactSchema).max(10_000),
}).strict().superRefine((response, ctx) => {
  const ids = new Set<string>()
  response.contacts.forEach((contact, index) => {
    if (ids.has(contact.contactId)) ctx.addIssue({ code: 'custom', path: ['contacts', index, 'contactId'], message: 'duplicate contact id' })
    ids.add(contact.contactId)
    if (contact.employerCompanyId !== response.verifiedCompanyId) {
      ctx.addIssue({ code: 'custom', path: ['contacts', index, 'employerCompanyId'], message: 'contact employer is not the requested company' })
    }
    contact.evidenceIds.forEach((id) => {
      if (!response.evidenceRefs.some((ref) => ref.id === id)) {
        ctx.addIssue({ code: 'custom', path: ['contacts', index, 'evidenceIds'], message: 'contact evidence is not closed by response' })
      }
    })
  })
})
export type LieyingContactEnrichmentResponse = z.infer<typeof lieyingContactEnrichmentResponseSchema>

const preservedFactValueSchema = z.union([z.string().trim().min(1).max(10_000), z.number().finite(), z.boolean(), z.null()])

/**
 * One normalized source observation preserved verbatim from the candidate
 * lineage. Only evidence-backed OBSERVED/INFERRED facts are projected; nothing
 * is invented, and UNKNOWN/contradicted facts stay out of the value channel.
 */
const preservedCandidateFactSchema = z.object({
  key: z.string().trim().min(1).max(128),
  state: z.enum(['OBSERVED', 'INFERRED']),
  value: preservedFactValueSchema,
  evidenceIds: sortedIdsSchema(1, 100),
}).strict()

const discoverySetCandidateSchema = z.object({
  id: idSchema,
  fingerprint: sha256Schema,
  tenantId: z.string().uuid(),
  companyName: textSchema,
  domains: z.array(z.string().trim().min(1).max(253)).max(20),
  providerIdentityKeys: sortedIdsSchema(1, 100),
  sourceCandidateIds: sortedIdsSchema(1, 100),
  facts: z.array(preservedCandidateFactSchema).max(1_000),
  evidenceIds: sortedIdsSchema(1, 100),
}).strict().superRefine((candidate, ctx) => {
  candidate.facts.forEach((fact, index) => {
    if (index > 0 && compareUtf16(candidate.facts[index - 1]!.key, fact.key) >= 0) {
      ctx.addIssue({ code: 'custom', path: ['facts', index, 'key'], message: 'preserved facts must be distinct and ordered by key' })
    }
    fact.evidenceIds.forEach((id) => {
      if (!candidate.evidenceIds.includes(id)) ctx.addIssue({ code: 'custom', path: ['facts', index, 'evidenceIds'], message: 'fact evidence must close over candidate evidence' })
    })
  })
})

const deduplicationGroupSchema = z.object({
  keyType: z.enum(['CANONICAL_COMPANY_ID', 'DOMAIN', 'PROVIDER_ENTITY_ID', 'NORMALIZED_NAME_COUNTRY']),
  key: idSchema,
  candidateIds: sortedIdsSchema(2, 100),
  resolution: z.enum(['MERGED', 'AMBIGUOUS', 'KEPT_SEPARATE']),
  evidenceIds: sortedIdsSchema(1, 100),
}).strict()

const providerUsageSchema = z.object({
  providerId: idSchema,
  providerRequestId: idSchema,
  adapterId: idSchema,
  usage: usageReceiptSchema,
}).strict()

const artifactIdentityFields = {
  artifactId: idSchema,
  artifactType: z.literal('candidate_company_set'),
  schemaVersion: z.literal(LIEYING_CANDIDATE_COMPANY_SET_SCHEMA_VERSION),
  version: versionSchema,
  fingerprint: sha256Schema,
  contentFingerprint: sha256Schema,
  tenantId: z.string().uuid(),
  entityId: idSchema,
} as const

export const lieyingCandidateCompanySetArtifactSchema = z.object({
  ...artifactIdentityFields,
  productProfileVersion: versionSchema,
  productProfileFingerprint: sha256Schema,
  searchStrategyVersion: versionSchema,
  searchStrategyFingerprint: sha256Schema,
  discoveryRunId: idSchema,
  candidates: z.array(discoverySetCandidateSchema).min(1).max(10_000),
  deduplicationGroups: z.array(deduplicationGroupSchema).max(1_000),
  conflicts: z.array(z.object({
    candidateIds: sortedIdsSchema(2, 100),
    field: idSchema,
    explanation: textSchema,
    evidenceIds: sortedIdsSchema(1, 100),
  }).strict()).max(1_000),
  providerUsage: z.array(providerUsageSchema).min(1).max(100),
  evidenceIds: sortedIdsSchema(1, 100),
  warnings: z.array(textSchema).max(1_000),
}).strict().superRefine((artifact, ctx) => {
  if (artifact.entityId !== artifact.discoveryRunId) {
    ctx.addIssue({ code: 'custom', path: ['entityId'], message: 'candidate set entity must be discoveryRunId' })
  }
  const candidateIds = new Set(artifact.candidates.map(({ id }) => id))
  artifact.candidates.forEach((candidate, index) => {
    if (candidate.tenantId !== artifact.tenantId) ctx.addIssue({ code: 'custom', path: ['candidates', index, 'tenantId'], message: 'cross-tenant candidate set entry' })
    candidate.sourceCandidateIds.forEach((id) => {
      if (!id) ctx.addIssue({ code: 'custom', path: ['candidates', index, 'sourceCandidateIds'], message: 'empty source candidate ID' })
    })
  })
  artifact.deduplicationGroups.forEach((group, index) => group.candidateIds.forEach((id) => {
    if (!candidateIds.has(id)) ctx.addIssue({ code: 'custom', path: ['deduplicationGroups', index, 'candidateIds'], message: 'deduplication group references unknown candidate' })
  }))
})
export type LieyingCandidateCompanySetArtifact = z.infer<typeof lieyingCandidateCompanySetArtifactSchema>

const enrichedContactSchema = z.object({
  contactId: idSchema,
  providerContactId: idSchema,
  displayName: textSchema,
  title: textSchema,
  role: contactRoleSchema,
  employerState: currentnessSchema,
  reachability: z.array(z.object({
    type: channelTypeSchema,
    state: currentnessSchema,
    verified: z.boolean(),
    addressFingerprint: sha256Schema.optional(),
    evidenceIds: sortedIdsSchema(0, 100),
  }).strict()).max(10),
  evidenceIds: sortedIdsSchema(1, 100),
  warnings: z.array(textSchema).max(100),
}).strict()

const suppressionStateSchema = z.object({
  state: currentnessSchema,
  evidenceIds: sortedIdsSchema(0, 100),
}).strict()

export const lieyingEnrichedContactSetArtifactSchema = z.object({
  artifactId: idSchema,
  artifactType: z.literal('enriched_contact_set'),
  schemaVersion: z.literal(LIEYING_ENRICHED_CONTACT_SET_SCHEMA_VERSION),
  version: versionSchema,
  fingerprint: sha256Schema,
  contentFingerprint: sha256Schema,
  tenantId: z.string().uuid(),
  entityId: idSchema,
  productProfileVersion: versionSchema,
  productProfileFingerprint: sha256Schema,
  resolvedCompanyId: idSchema,
  verifiedCompanyArtifactId: idSchema,
  verifiedCompanyFingerprint: sha256Schema,
  companyDomain: z.string().trim().min(1).max(253).optional(),
  providerIdentityKeys: sortedIdsSchema(1, 100),
  suppression: suppressionStateSchema,
  contacts: z.array(enrichedContactSchema).min(1).max(10_000),
  conflicts: z.array(z.object({
    contactIds: sortedIdsSchema(2, 100),
    field: idSchema,
    explanation: textSchema,
    evidenceIds: sortedIdsSchema(1, 100),
  }).strict()).max(1_000),
  evidenceIds: sortedIdsSchema(1, 100),
  warnings: z.array(textSchema).max(1_000),
}).strict().superRefine((artifact, ctx) => {
  if (artifact.entityId !== artifact.resolvedCompanyId) {
    ctx.addIssue({ code: 'custom', path: ['entityId'], message: 'contact set entity must be resolvedCompanyId' })
  }
  artifact.suppression.evidenceIds.forEach((id) => {
    if (!artifact.evidenceIds.includes(id)) ctx.addIssue({ code: 'custom', path: ['suppression', 'evidenceIds'], message: 'suppression evidence does not close over artifact evidence' })
  })
  artifact.contacts.forEach((contact, index) => {
    contact.evidenceIds.forEach((id) => {
      if (!artifact.evidenceIds.includes(id)) ctx.addIssue({ code: 'custom', path: ['contacts', index, 'evidenceIds'], message: 'contact evidence does not close over artifact evidence' })
    })
    contact.reachability.forEach((channel, channelIndex) => channel.evidenceIds.forEach((id) => {
      if (!contact.evidenceIds.includes(id)) ctx.addIssue({ code: 'custom', path: ['contacts', index, 'reachability', channelIndex, 'evidenceIds'], message: 'channel evidence does not close over contact evidence' })
    }))
  })
})
export type LieyingEnrichedContactSetArtifact = z.infer<typeof lieyingEnrichedContactSetArtifactSchema>

const discoverInputDataSchema = z.object({
  strategyArtifact: lieyingStrategyArtifactIdentitySchema,
  responseFixtureIds: sortedIdsSchema(1, 100),
  expectedResponses: z.array(lieyingExpectedResponseIdentitySchema).min(1).max(100),
  budget: providerBudgetSchema,
}).strict().superRefine((data, ctx) => {
  const fixtureIds = data.expectedResponses.map(({ fixtureId }) => fixtureId)
  if (fixtureIds.length !== data.responseFixtureIds.length
    || fixtureIds.some((id, index) => id !== data.responseFixtureIds[index])) {
    ctx.addIssue({ code: 'custom', path: ['expectedResponses'], message: 'expectedResponses must align exactly with responseFixtureIds order' })
  }
})

const enrichInputDataSchema = z.object({
  verifiedCompanyArtifact: lieyingVerifiedCompanyIdentityArtifactIdentitySchema,
  candidateArtifact: lieyingCandidateArtifactIdentitySchema,
  responseFixtureIds: sortedIdsSchema(1, 1),
  expectedResponse: lieyingExpectedEnrichmentResponseIdentitySchema,
  suppression: suppressionStateSchema.optional(),
}).strict().superRefine((data, ctx) => {
  if (data.expectedResponse.fixtureId !== data.responseFixtureIds[0]) {
    ctx.addIssue({ code: 'custom', path: ['expectedResponse', 'fixtureId'], message: 'expectedResponse must bind the single contact response fixture' })
  }
})

function sharedInputRefinement(input: { context: { agentId: string; tenantId: string }; evidenceRefs: readonly AgentEvidenceRef[] }, ctx: z.RefinementCtx): void {
  if (input.context.agentId !== 'lieying') ctx.addIssue({ code: 'custom', path: ['context', 'agentId'], message: 'Lieying input requires lieying Agent context' })
  input.evidenceRefs.forEach((ref, index) => {
    if (ref.tenantId !== input.context.tenantId) ctx.addIssue({ code: 'custom', path: ['evidenceRefs', index, 'tenantId'], message: 'cross-tenant evidence' })
  })
}

export const lieyingDiscoverBuyersInputSchema = agentSkillInputSchema.safeExtend({
  context: agentRunContextSchema,
  data: discoverInputDataSchema,
}).superRefine((input, ctx) => {
  sharedInputRefinement(input, ctx)
  if (input.data.strategyArtifact.tenantId !== input.context.tenantId) ctx.addIssue({ code: 'custom', path: ['data', 'strategyArtifact', 'tenantId'], message: 'strategy tenant mismatch' })
})
export type LieyingDiscoverBuyersInput = z.infer<typeof lieyingDiscoverBuyersInputSchema>

export const lieyingEnrichBuyerContactsInputSchema = agentSkillInputSchema.safeExtend({
  context: agentRunContextSchema,
  data: enrichInputDataSchema,
}).superRefine((input, ctx) => {
  sharedInputRefinement(input, ctx)
  if (input.data.verifiedCompanyArtifact.tenantId !== input.context.tenantId) ctx.addIssue({ code: 'custom', path: ['data', 'verifiedCompanyArtifact', 'tenantId'], message: 'verified company tenant mismatch' })
  if (input.data.candidateArtifact.tenantId !== input.context.tenantId) ctx.addIssue({ code: 'custom', path: ['data', 'candidateArtifact', 'tenantId'], message: 'candidate lineage tenant mismatch' })
  input.data.candidateArtifact.rawEvidenceIds.forEach((id) => {
    if (!input.evidenceRefs.some((ref) => ref.id === id)) ctx.addIssue({ code: 'custom', path: ['data', 'candidateArtifact', 'rawEvidenceIds'], message: 'candidate lineage evidence is not declared' })
  })
  if (input.data.suppression) input.data.suppression.evidenceIds.forEach((id) => {
    if (!input.evidenceRefs.some((ref) => ref.id === id)) ctx.addIssue({ code: 'custom', path: ['data', 'suppression', 'evidenceIds'], message: 'suppression evidence is not declared' })
  })
})
export type LieyingEnrichBuyerContactsInput = z.infer<typeof lieyingEnrichBuyerContactsInputSchema>

const terminalDataSchema = z.object({
  reasonCode: idSchema,
  summary: textSchema,
  evidenceIds: sortedIdsSchema(0, 100),
  suppression: suppressionStateSchema.optional(),
}).strict()

const discoverCompletedDataSchema = z.object({
  artifact: lieyingCandidateCompanySetArtifactSchema,
  discoveryRunId: idSchema,
  warnings: z.array(textSchema).max(1_000),
}).strict()

const enrichCompletedDataSchema = z.object({
  artifact: lieyingEnrichedContactSetArtifactSchema,
  resolvedCompanyId: idSchema,
  warnings: z.array(textSchema).max(1_000),
}).strict()

export const lieyingDiscoverBuyersResultDataSchema = z.union([discoverCompletedDataSchema, terminalDataSchema])
export const lieyingEnrichBuyerContactsResultDataSchema = z.union([enrichCompletedDataSchema, terminalDataSchema])

export const lieyingDiscoverBuyersResultSchema = agentSkillResultSchema.safeExtend({
  skillId: z.literal(LIEYING_DISCOVER_BUYERS_SKILL_ID),
  data: lieyingDiscoverBuyersResultDataSchema,
}).superRefine((result, ctx) => {
  const data = result.data as { artifact?: LieyingCandidateCompanySetArtifact; reasonCode?: string }
  if (result.status === 'completed') {
    if (!data.artifact) ctx.addIssue({ code: 'custom', path: ['data'], message: 'completed discovery requires candidate set artifact' })
    if (result.nextHandoffs.join(',') !== 'lieying/verify-company-identity') ctx.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'completed discovery emits Verify intent only' })
  } else {
    if (data.artifact) ctx.addIssue({ code: 'custom', path: ['data'], message: 'non-completed discovery cannot emit candidate set artifact' })
    if (result.nextHandoffs.length > 0) ctx.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'non-completed discovery cannot hand off' })
  }
  if ((result.status === 'stopped' || result.status === 'failed') && result.evidenceRefs.length > 0) ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'terminal discovery cannot project evidence' })
  if ((result.status === 'needs_review' || result.status === 'completed') && result.evidenceRefs.length === 0) ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'diagnostic discovery requires evidence' })
  if ((result.status === 'failed') && !data.reasonCode) ctx.addIssue({ code: 'custom', path: ['data', 'reasonCode'], message: 'failed discovery requires reason code' })
})
export type LieyingDiscoverBuyersResult = z.infer<typeof lieyingDiscoverBuyersResultSchema>

export const lieyingEnrichBuyerContactsResultSchema = agentSkillResultSchema.safeExtend({
  skillId: z.literal(LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID),
  data: lieyingEnrichBuyerContactsResultDataSchema,
}).superRefine((result, ctx) => {
  const data = result.data as { artifact?: LieyingEnrichedContactSetArtifact; reasonCode?: string }
  if (result.status === 'completed') {
    if (!data.artifact) ctx.addIssue({ code: 'custom', path: ['data'], message: 'completed enrichment requires contact set artifact' })
    if (result.nextHandoffs.join(',') !== 'zhiyin/score-buyer-opportunity') ctx.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'completed enrichment emits Zhiyin score intent only' })
  } else {
    if (data.artifact) ctx.addIssue({ code: 'custom', path: ['data'], message: 'non-completed enrichment cannot emit contact set artifact' })
    if (result.nextHandoffs.length > 0) ctx.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'non-completed enrichment cannot hand off' })
  }
  if ((result.status === 'stopped' || result.status === 'failed') && result.evidenceRefs.length > 0) ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'terminal enrichment cannot project evidence' })
  if ((result.status === 'needs_review' || result.status === 'completed') && result.evidenceRefs.length === 0) ctx.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'diagnostic enrichment requires evidence' })
  if ((result.status === 'failed') && !data.reasonCode) ctx.addIssue({ code: 'custom', path: ['data', 'reasonCode'], message: 'failed enrichment requires reason code' })
})
export type LieyingEnrichBuyerContactsResult = z.infer<typeof lieyingEnrichBuyerContactsResultSchema>

function toSnakeKey(key: string): string {
  return key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
}

function toCamelKey(key: string): string {
  return key.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase())
}

function mapKeysDeep(value: unknown, mapKey: (key: string) => string): unknown {
  if (Array.isArray(value)) return value.map((entry) => mapKeysDeep(entry, mapKey))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, entry]) => [mapKey(key), mapKeysDeep(entry, mapKey)]))
  }
  return value
}

/** Public snake_case adapters. The runtime shape remains the authority. */
export function toLieyingDiscoverBuyersInputManifest(input: LieyingDiscoverBuyersInput) {
  const manifest = toAgentSkillInputManifest(lieyingDiscoverBuyersInputSchema.parse(input))
  return { ...manifest, data: mapKeysDeep(manifest.data, toSnakeKey) }
}
export function fromLieyingDiscoverBuyersInputManifest(manifest: unknown): LieyingDiscoverBuyersInput {
  const raw = manifest as Record<string, unknown>
  return lieyingDiscoverBuyersInputSchema.parse(fromAgentSkillInputManifest({ ...raw, data: mapKeysDeep(raw.data, toCamelKey) }))
}
export function toLieyingDiscoverBuyersResultManifest(result: LieyingDiscoverBuyersResult) {
  const manifest = toAgentSkillResultManifest(lieyingDiscoverBuyersResultSchema.parse(result))
  return { ...manifest, data: mapKeysDeep(manifest.data, toSnakeKey) }
}
export function fromLieyingDiscoverBuyersResultManifest(manifest: unknown): LieyingDiscoverBuyersResult {
  const raw = manifest as Record<string, unknown>
  return lieyingDiscoverBuyersResultSchema.parse(fromAgentSkillResultManifest({ ...raw, data: mapKeysDeep(raw.data, toCamelKey) }))
}
export function toLieyingEnrichBuyerContactsInputManifest(input: LieyingEnrichBuyerContactsInput) {
  const manifest = toAgentSkillInputManifest(lieyingEnrichBuyerContactsInputSchema.parse(input))
  return { ...manifest, data: mapKeysDeep(manifest.data, toSnakeKey) }
}
export function fromLieyingEnrichBuyerContactsInputManifest(manifest: unknown): LieyingEnrichBuyerContactsInput {
  const raw = manifest as Record<string, unknown>
  return lieyingEnrichBuyerContactsInputSchema.parse(fromAgentSkillInputManifest({ ...raw, data: mapKeysDeep(raw.data, toCamelKey) }))
}
export function toLieyingEnrichBuyerContactsResultManifest(result: LieyingEnrichBuyerContactsResult) {
  const manifest = toAgentSkillResultManifest(lieyingEnrichBuyerContactsResultSchema.parse(result))
  return { ...manifest, data: mapKeysDeep(manifest.data, toSnakeKey) }
}
export function fromLieyingEnrichBuyerContactsResultManifest(manifest: unknown): LieyingEnrichBuyerContactsResult {
  const raw = manifest as Record<string, unknown>
  return lieyingEnrichBuyerContactsResultSchema.parse(fromAgentSkillResultManifest({ ...raw, data: mapKeysDeep(raw.data, toCamelKey) }))
}

export function computeLieyingCandidateSetContentFingerprint(value: Omit<LieyingCandidateCompanySetArtifact, 'artifactId' | 'fingerprint' | 'contentFingerprint' | 'tenantId' | 'entityId'>): string {
  return computeAgentCanonicalFingerprint(value)
}

export function computeLieyingEnrichedContactSetContentFingerprint(value: Omit<LieyingEnrichedContactSetArtifact, 'artifactId' | 'fingerprint' | 'contentFingerprint' | 'tenantId' | 'entityId'>): string {
  return computeAgentCanonicalFingerprint(value)
}
