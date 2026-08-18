import { z } from 'zod'

import {
  agentDateTimeSchema,
  agentOpaqueVersionSchema,
  agentRunContextSchema,
  agentSha256Schema,
  agentSkillInputSchema,
  agentSkillResultSchema,
  fromAgentSkillInputManifest,
  fromAgentSkillResultManifest,
  toAgentSkillInputManifest,
  toAgentSkillResultManifest,
} from './agent-runtime.js'
import { lieyingCandidateArtifactIdentitySchema } from './lieying-runtime.js'

/**
 * The public boundary for the contact-enrichment Skill.
 *
 * The request names a resolved company artifact and contact-provider responses; it never carries
 * the responses themselves. The payloads are read back through the provider port, so a caller has
 * nowhere to put a finished contact list even if it wanted to.
 *
 * The person-level rule is the company rule applied to people: only structural evidence asserts
 * identity. A personal email on the company's own domain asserts a person; a same name, a social
 * profile, an aggregator page, or a shared mailbox never does — they produce a `POSSIBLE` entry
 * with its basis spelled out, and when nothing is assertable the Skill stops with an empty result
 * and an explanation rather than shipping the closest-looking row.
 */

export const LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID = 'lieying/enrich-buyer-contacts' as const
export const LIEYING_ENRICH_MODULE_VERSION = 'lieying-enrich-buyer-contacts/1' as const
export const ENRICHED_CONTACT_SET_SCHEMA_VERSION = 'enriched-contact-set/v1' as const

const identifierSchema = z.string().trim().min(1).max(256)
const shortTextSchema = z.string().trim().min(1).max(1_000)

function assertUniqueIds(ids: readonly string[], ctx: z.RefinementCtx, message = 'evidence IDs must be unique'): void {
  const seen = new Set<string>()
  ids.forEach((id, index) => {
    if (seen.has(id)) ctx.addIssue({ code: 'custom', path: [index], message })
    seen.add(id)
  })
}

function uniqueEvidenceIdsSchema(maxItems = 100, minItems = 0) {
  return z.array(identifierSchema).min(minItems).max(maxItems).superRefine((ids, ctx) => {
    assertUniqueIds(ids, ctx)
  })
}

function deeplyEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right)
      && left.length === right.length
      && left.every((value, index) => deeplyEqual(value, right[index]))
  }
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false
  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>
  const leftKeys = Object.keys(leftRecord)
  const rightKeys = Object.keys(rightRecord)
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key) => Object.hasOwn(rightRecord, key) && deeplyEqual(leftRecord[key], rightRecord[key]))
}

/** A pointer to one contact-provider response. The body lives behind the provider port, not in here. */
export const lieyingContactResponseRefSchema = z.object({
  fixtureId: identifierSchema,
  providerId: identifierSchema,
  retrievedAt: z.string().datetime(),
  sourceConfidence: z.number().finite().min(0).max(1),
  sourceUri: z.string().url().max(2_000).optional(),
  license: shortTextSchema.optional(),
}).strict()

export type LieyingContactResponseRef = z.infer<typeof lieyingContactResponseRefSchema>

export const lieyingEnrichBuyerContactsDataSchema = z.object({
  companyArtifact: lieyingCandidateArtifactIdentitySchema,
  contactResponses: z.array(lieyingContactResponseRefSchema).min(1).max(100),
}).strict().superRefine((data, context) => {
  const fixtures = new Set(data.contactResponses.map((response) => response.fixtureId))
  if (fixtures.size !== data.contactResponses.length) {
    context.addIssue({ code: 'custom', path: ['contactResponses'], message: 'contact responses must be distinct' })
  }
})

export const lieyingEnrichBuyerContactsInputSchema = agentSkillInputSchema.safeExtend({
  context: agentRunContextSchema,
  data: lieyingEnrichBuyerContactsDataSchema,
}).superRefine((input, context) => {
  if (input.context.agentId !== 'lieying') {
    context.addIssue({ code: 'custom', path: ['context', 'agentId'], message: 'Lieying enrichment requires lieying Agent context' })
  }
  if (input.evidenceRefs.some((ref) => ref.tenantId !== input.context.tenantId)) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'cross-tenant evidence' })
  }
  if (input.data.companyArtifact.tenantId !== input.context.tenantId) {
    context.addIssue({ code: 'custom', path: ['data', 'companyArtifact', 'tenantId'], message: 'company artifact tenant mismatch' })
  }
})

export type LieyingEnrichBuyerContactsInput = z.infer<typeof lieyingEnrichBuyerContactsInputSchema>

export const lieyingContactChannelSchema = z.object({
  kind: z.enum(['email', 'phone', 'profile']),
  value: shortTextSchema,
  verification: z.enum(['STRUCTURAL_DOMAIN_MATCH', 'PROVIDER_CLAIM']),
}).strict()

export const lieyingContactRoleRelevanceSchema = z.enum(['HIGH', 'MEDIUM', 'LOW'])

/**
 * An asserted person: bound to the verified company by a personal email on the company domain.
 * That is the only assertion basis this Skill recognizes — the same structural standard the
 * company identity Skill applies to companies, applied to people.
 */
export const lieyingAssertedContactSchema = z.object({
  contactId: identifierSchema,
  identityState: z.literal('ASSERTED'),
  identityBasis: z.tuple([z.literal('company_domain_email')]),
  fullName: shortTextSchema,
  title: shortTextSchema.optional(),
  roleRelevance: lieyingContactRoleRelevanceSchema,
  channels: z.array(lieyingContactChannelSchema).min(1).max(10),
  providerId: identifierSchema,
  providerRecordId: identifierSchema,
  evidenceRefs: uniqueEvidenceIdsSchema(100, 1),
}).strict().superRefine((contact, context) => {
  const structuralEmails = contact.channels.filter((channel) =>
    channel.kind === 'email' && channel.verification === 'STRUCTURAL_DOMAIN_MATCH')
  if (structuralEmails.length !== 1) {
    context.addIssue({ code: 'custom', path: ['channels'], message: 'an asserted contact requires exactly one structural company-domain email channel' })
  }
})

/** What kept a row from being asserted. The basis list is the explanation, not a downgrade path. */
export const lieyingPossibleIdentityBasisSchema = z.enum([
  'shared_mailbox_only',
  'provider_claim_only',
  'foreign_or_unknown_email_domain',
  'profile_page_not_identity',
])

/**
 * A possible person: something suggests this name at this company, but nothing structural proves
 * it. Possible contacts deliberately carry no channel — a channel on an unasserted person would be
 * used for outreach as if the person were known.
 */
export const lieyingPossibleContactSchema = z.object({
  contactId: identifierSchema,
  identityState: z.literal('POSSIBLE'),
  identityBasis: z.array(lieyingPossibleIdentityBasisSchema).min(1).max(10),
  fullName: shortTextSchema,
  title: shortTextSchema.optional(),
  roleRelevance: lieyingContactRoleRelevanceSchema,
  channels: z.array(z.never()).max(0),
  reason: shortTextSchema,
  providerId: identifierSchema,
  providerRecordId: identifierSchema,
  evidenceRefs: uniqueEvidenceIdsSchema(100, 1),
}).strict()

export const lieyingExcludedContactSchema = z.object({
  providerId: identifierSchema,
  providerRecordId: identifierSchema,
  fullName: shortTextSchema.optional(),
  reasonCode: z.enum(['OTHER_COMPANY_DOMAIN', 'NO_COMPANY_BINDING', 'UNIDENTIFIABLE_PERSON']),
  detail: shortTextSchema,
}).strict()

export type LieyingAssertedContact = z.infer<typeof lieyingAssertedContactSchema>
export type LieyingPossibleContact = z.infer<typeof lieyingPossibleContactSchema>
export type LieyingExcludedContact = z.infer<typeof lieyingExcludedContactSchema>

const artifactIdentitySchema = z.object({
  artifactId: identifierSchema,
  artifactType: z.string().trim().min(1).max(256),
  schemaVersion: z.string().trim().min(1).max(128),
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  contentFingerprint: agentSha256Schema,
  tenantId: z.string().uuid(),
  entityId: identifierSchema,
}).strict()

const enrichmentOutcomeFields = {
  candidateId: identifierSchema,
  candidateFingerprint: agentSha256Schema,
  discoveryRunId: z.string().trim().min(1).max(256),
  resolvedCompanyId: identifierSchema,
  companyName: shortTextSchema,
  domain: identifierSchema,
  contacts: z.array(lieyingAssertedContactSchema).min(1).max(1_000),
  possibleContacts: z.array(lieyingPossibleContactSchema).max(1_000),
  excluded: z.array(lieyingExcludedContactSchema).max(1_000),
  warnings: z.array(shortTextSchema).max(1_000),
} as const

export const lieyingEnrichedContactSetArtifactSchema = artifactIdentitySchema.extend({
  artifactType: z.literal('enriched_contact_set'),
  schemaVersion: z.literal(ENRICHED_CONTACT_SET_SCHEMA_VERSION),
  ...enrichmentOutcomeFields,
  enrichedAt: agentDateTimeSchema,
  evidenceIds: uniqueEvidenceIdsSchema(100, 1),
}).strict()

export type LieyingEnrichedContactSetArtifact = z.infer<typeof lieyingEnrichedContactSetArtifactSchema>

const lieyingEnrichedDataSchema = z.object({
  ...enrichmentOutcomeFields,
  enrichmentState: z.literal('ENRICHED'),
  artifact: lieyingEnrichedContactSetArtifactSchema,
  reviewReasons: z.array(z.never()).max(0),
}).strict().superRefine((data, context) => {
  const { artifact } = data
  if (artifact.candidateId !== data.candidateId) {
    context.addIssue({ code: 'custom', path: ['artifact', 'candidateId'], message: 'artifact candidateId must match result data' })
  }
  if (artifact.candidateFingerprint !== data.candidateFingerprint) {
    context.addIssue({ code: 'custom', path: ['artifact', 'candidateFingerprint'], message: 'artifact candidateFingerprint must match result data' })
  }
  if (artifact.resolvedCompanyId !== data.resolvedCompanyId || artifact.entityId !== data.resolvedCompanyId) {
    context.addIssue({ code: 'custom', path: ['artifact', 'resolvedCompanyId'], message: 'artifact company binding must match result data' })
  }
  if (artifact.domain !== data.domain || artifact.companyName !== data.companyName) {
    context.addIssue({ code: 'custom', path: ['artifact', 'domain'], message: 'artifact company identity must match result data' })
  }
  if (!deeplyEqual(artifact.contacts, data.contacts)
    || !deeplyEqual(artifact.possibleContacts, data.possibleContacts)
    || !deeplyEqual(artifact.excluded, data.excluded)
    || !deeplyEqual(artifact.warnings, data.warnings)) {
    context.addIssue({ code: 'custom', path: ['artifact'], message: 'artifact contact content must match result data' })
  }
})

/**
 * Stopped/failed are safe terminal outcomes, not contact artifacts. Keeping them as a separate
 * branch prevents callers from fabricating an ENRICHED payload just to satisfy the result union.
 */
const lieyingEnrichTerminalResultDataSchema = z.object({
  reasonCode: identifierSchema,
  summary: z.string().trim().min(1).max(1_000),
}).strict()

export const lieyingEnrichStoppedReasonCodeSchema = z.enum([
  'unresolved_company_identity',
  'insufficient_or_stale_evidence',
])

export const lieyingEnrichBuyerContactsResultDataSchema = z.union([
  lieyingEnrichedDataSchema,
  lieyingEnrichTerminalResultDataSchema,
])

export type LieyingEnrichBuyerContactsResultData = z.infer<typeof lieyingEnrichBuyerContactsResultDataSchema>

export const lieyingEnrichBuyerContactsResultSchema = agentSkillResultSchema.safeExtend({
  skillId: z.literal(LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID),
  data: lieyingEnrichBuyerContactsResultDataSchema,
}).superRefine((result, context) => {
  const data = result.data as { enrichmentState?: string; reasonCode?: string; contacts?: unknown[] }
  if (result.status === 'completed' && data.enrichmentState !== 'ENRICHED') {
    context.addIssue({ code: 'custom', path: ['data', 'enrichmentState'], message: 'completed enrichment requires ENRICHED data' })
  }
  if (result.status === 'needs_review') {
    context.addIssue({ code: 'custom', path: ['status'], message: 'enrich-buyer-contacts does not emit needs_review; weak rows stay POSSIBLE inside a completed result' })
  }
  if ((result.status === 'stopped' || result.status === 'failed') && !data.reasonCode) {
    context.addIssue({ code: 'custom', path: ['data', 'reasonCode'], message: 'terminal enrichment requires a safe reason code' })
  }
  if (result.status === 'stopped' && !lieyingEnrichStoppedReasonCodeSchema.safeParse(data.reasonCode).success) {
    context.addIssue({ code: 'custom', path: ['data', 'reasonCode'], message: 'stopped reasonCode must match the public stopped contract' })
  }
  if (result.status === 'completed') {
    if (result.nextHandoffs.join(',') !== 'zhiyin/score-buyer-opportunity') {
      context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'completed enrichment requires the score-buyer-opportunity output intent' })
    }
    if (!data.contacts || data.contacts.length === 0) {
      context.addIssue({ code: 'custom', path: ['data', 'contacts'], message: 'completed enrichment must carry at least one asserted contact' })
    }
  }
  if (result.status !== 'completed' && result.nextHandoffs.length > 0) {
    context.addIssue({ code: 'custom', path: ['nextHandoffs'], message: 'non-completed enrichment cannot hand off' })
  }
  if ((result.status === 'stopped' || result.status === 'failed') && result.evidenceRefs.length > 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'stopped and failed enrichment cannot project evidence' })
  }
})

export type LieyingEnrichBuyerContactsResult = z.infer<typeof lieyingEnrichBuyerContactsResultSchema>

const lieyingCompanyArtifactManifestSchema = z.object({
  artifact_id: identifierSchema,
  artifact_type: z.literal('candidate_company'),
  schema_version: z.literal('candidate-company/v1'),
  version: agentOpaqueVersionSchema,
  fingerprint: agentSha256Schema,
  content_fingerprint: agentSha256Schema,
  tenant_id: z.string().uuid(),
  entity_id: identifierSchema,
  raw_evidence_ids: z.array(identifierSchema).min(1).max(100),
}).strict().superRefine((identity, ctx) => {
  identity.raw_evidence_ids.forEach((id, index) => {
    if (index > 0 && identity.raw_evidence_ids[index - 1]! >= id) {
      ctx.addIssue({ code: 'custom', path: ['raw_evidence_ids', index], message: 'raw_evidence_ids must be strictly sorted by UTF-16 code units' })
    }
  })
})

type LieyingCompanyArtifactManifest = z.infer<typeof lieyingCompanyArtifactManifestSchema>

function toLieyingCompanyArtifactManifest(identity: LieyingEnrichBuyerContactsInput['data']['companyArtifact']): LieyingCompanyArtifactManifest {
  return {
    artifact_id: identity.artifactId,
    artifact_type: identity.artifactType,
    schema_version: identity.schemaVersion,
    version: identity.version,
    fingerprint: identity.fingerprint,
    content_fingerprint: identity.contentFingerprint,
    tenant_id: identity.tenantId,
    entity_id: identity.entityId,
    raw_evidence_ids: [...identity.rawEvidenceIds],
  }
}

function fromLieyingCompanyArtifactManifest(raw: LieyingCompanyArtifactManifest): LieyingEnrichBuyerContactsInput['data']['companyArtifact'] {
  return {
    artifactId: raw.artifact_id,
    artifactType: raw.artifact_type,
    schemaVersion: raw.schema_version,
    version: raw.version,
    fingerprint: raw.fingerprint,
    contentFingerprint: raw.content_fingerprint,
    tenantId: raw.tenant_id,
    entityId: raw.entity_id,
    rawEvidenceIds: [...raw.raw_evidence_ids],
  }
}

/** Convert the nested Lieying enrichment input to its public snake_case manifest. */
export function toLieyingEnrichBuyerContactsInputManifest(input: LieyingEnrichBuyerContactsInput) {
  const parsed = lieyingEnrichBuyerContactsInputSchema.parse(input)
  const manifest = toAgentSkillInputManifest(parsed)
  return {
    ...manifest,
    data: {
      company_artifact: toLieyingCompanyArtifactManifest(parsed.data.companyArtifact),
      contact_responses: parsed.data.contactResponses.map((response) => ({
        fixture_id: response.fixtureId,
        provider_id: response.providerId,
        retrieved_at: response.retrievedAt,
        source_confidence: response.sourceConfidence,
        ...(response.sourceUri ? { source_uri: response.sourceUri } : {}),
        ...(response.license ? { license: response.license } : {}),
      })),
    },
  }
}

/** Parse a public snake_case Lieying enrichment input and restore the exact runtime nested shape. */
export function fromLieyingEnrichBuyerContactsInputManifest(manifest: unknown): LieyingEnrichBuyerContactsInput {
  const raw = z.object({
    data: z.object({
      company_artifact: lieyingCompanyArtifactManifestSchema,
      contact_responses: z.array(z.object({
        fixture_id: identifierSchema,
        provider_id: identifierSchema,
        retrieved_at: z.string().datetime(),
        source_confidence: z.number().finite().min(0).max(1),
        source_uri: z.string().url().max(2_000).optional(),
        license: shortTextSchema.optional(),
      }).strict()).min(1).max(100),
    }).strict(),
  }).passthrough().parse(manifest)
  const runtimeManifest = {
    ...(manifest as Record<string, unknown>),
    data: {
      companyArtifact: fromLieyingCompanyArtifactManifest(raw.data.company_artifact),
      contactResponses: raw.data.contact_responses.map((response) => ({
        fixtureId: response.fixture_id,
        providerId: response.provider_id,
        retrievedAt: response.retrieved_at,
        sourceConfidence: response.source_confidence,
        ...(response.source_uri ? { sourceUri: response.source_uri } : {}),
        ...(response.license ? { license: response.license } : {}),
      })),
    },
  }
  return lieyingEnrichBuyerContactsInputSchema.parse(fromAgentSkillInputManifest(runtimeManifest))
}

/** Preserve the exact Lieying nested result shape while applying the public envelope adapter. */
export function toLieyingEnrichBuyerContactsResultManifest(result: LieyingEnrichBuyerContactsResult) {
  return toAgentSkillResultManifest(lieyingEnrichBuyerContactsResultSchema.parse(result))
}

/** Parse the public Lieying enrichment result states back to the exact runtime result shape. */
export function fromLieyingEnrichBuyerContactsResultManifest(manifest: unknown): LieyingEnrichBuyerContactsResult {
  return lieyingEnrichBuyerContactsResultSchema.parse(fromAgentSkillResultManifest(manifest))
}
