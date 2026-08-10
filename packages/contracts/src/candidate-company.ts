import { z } from 'zod'

import { qualificationV2EvidenceSchema } from './qualification-v2.js'
import { qualificationFactStateSchema } from './qualification-v2-1.js'

const scopedIdSchema = z.string().trim().min(1).max(256)
const dateTimeSchema = z.string().datetime({ offset: true })
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/)
const rawEvidenceIdSchema = z.string().regex(/^raw-discovery:[a-f0-9]{64}$/)
const discoveryRunIdSchema = z.string().regex(/^discovery-run:[a-f0-9]{64}$/)
const candidateCompanyIdSchema = z.string().regex(/^candidate-company:[a-f0-9]{64}$/)
const compareCodeUnits = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)
const canonicalTupleKey = (...values: string[]) => JSON.stringify(values)

export const discoveryEvidenceReferenceSchema = z.object({
  tenantId: scopedIdSchema,
  rawEvidenceId: rawEvidenceIdSchema,
}).strict()

const evidenceReferenceKey = (reference: z.infer<typeof discoveryEvidenceReferenceSchema>) =>
  canonicalTupleKey(reference.tenantId, reference.rawEvidenceId)

const evidenceRefsSchema = (minimum: number, maximum: number) => z.array(discoveryEvidenceReferenceSchema)
  .min(minimum)
  .max(maximum)
  .superRefine((references, context) => {
    for (let index = 0; index < references.length; index += 1) {
      const reference = references[index]!
      const key = evidenceReferenceKey(reference)
      if (index > 0 && compareCodeUnits(evidenceReferenceKey(references[index - 1]!), key) >= 0) {
        context.addIssue({
          code: 'custom',
          path: [index],
          message: 'Evidence references must be distinct and ordered by tenant and raw evidence ID',
        })
      }
    }
  })

const canonicalWarningsSchema = z.array(z.string().trim().min(1).max(1_000)).max(1_000)
  .superRefine((warnings, context) => {
    for (let index = 1; index < warnings.length; index += 1) {
      if (compareCodeUnits(warnings[index - 1]!, warnings[index]!) >= 0) {
        context.addIssue({ code: 'custom', path: [index], message: 'Warnings must be distinct and ordered' })
      }
    }
  })

const containsReference = (
  references: readonly z.infer<typeof discoveryEvidenceReferenceSchema>[],
  reference: z.infer<typeof discoveryEvidenceReferenceSchema>,
) => references.some((item) => evidenceReferenceKey(item) === evidenceReferenceKey(reference))

export const rawDiscoveryEvidenceSchema = z.object({
  schemaVersion: z.literal('discovery-evidence/raw-v1'),
  id: rawEvidenceIdSchema,
  tenantId: scopedIdSchema,
  providerId: scopedIdSchema,
  providerRecordId: scopedIdSchema,
  payload: z.json(),
  payloadSha256: sha256Schema,
  retrievedAt: dateTimeSchema,
  observedAt: dateTimeSchema.optional(),
  sourceUri: z.string().url().max(2_000).optional(),
  license: z.string().trim().min(1).max(1_000).optional(),
  evidence: qualificationV2EvidenceSchema,
}).strict().superRefine((evidence, context) => {
  if (evidence.evidence.tenantId !== evidence.tenantId) {
    context.addIssue({ code: 'custom', path: ['evidence', 'tenantId'], message: 'Evidence descriptor tenant must match raw discovery evidence tenant' })
  }
  if (evidence.evidence.id !== evidence.id) {
    context.addIssue({ code: 'custom', path: ['evidence', 'id'], message: 'Evidence descriptor ID must match raw discovery evidence ID' })
  }
})

const providerRequestIdentitySchema = z.object({
  tenantId: scopedIdSchema,
  providerId: scopedIdSchema,
  providerRequestId: scopedIdSchema,
  requestFingerprint: sha256Schema,
  requestedAt: dateTimeSchema,
  rawEvidenceRefs: evidenceRefsSchema(1, 1_000),
}).strict()

export const discoveryRunDefinitionSchema = z.object({
  schemaVersion: z.literal('buyer-discovery/run-v1'),
  id: discoveryRunIdSchema,
  fingerprint: sha256Schema,
  tenantId: scopedIdSchema,
  productQualificationProfileVersion: z.string().trim().min(1).max(128),
  productQualificationProfileFingerprint: sha256Schema,
  searchStrategyVersion: z.string().trim().min(1).max(128),
  searchStrategyFingerprint: sha256Schema,
  startedAt: dateTimeSchema,
  completedAt: dateTimeSchema.optional(),
  providerRequests: z.array(providerRequestIdentitySchema).min(1).max(100),
  warnings: canonicalWarningsSchema,
}).strict().superRefine((run, context) => {
  if (run.completedAt && Date.parse(run.completedAt) < Date.parse(run.startedAt)) {
    context.addIssue({ code: 'custom', path: ['completedAt'], message: 'Discovery run completion cannot precede its start' })
  }
  run.providerRequests.forEach((request, index) => {
    if (request.tenantId !== run.tenantId) {
      context.addIssue({ code: 'custom', path: ['providerRequests', index, 'tenantId'], message: 'Provider request tenant must match discovery run tenant' })
    }
    request.rawEvidenceRefs.forEach((reference, referenceIndex) => {
      if (reference.tenantId !== run.tenantId) {
        context.addIssue({ code: 'custom', path: ['providerRequests', index, 'rawEvidenceRefs', referenceIndex, 'tenantId'], message: 'Provider request evidence tenant must match discovery run tenant' })
      }
    })
  })
  for (let index = 1; index < run.providerRequests.length; index += 1) {
    const previous = run.providerRequests[index - 1]!
    const current = run.providerRequests[index]!
    if (compareCodeUnits(
      canonicalTupleKey(previous.providerId, previous.providerRequestId),
      canonicalTupleKey(current.providerId, current.providerRequestId),
    ) >= 0) {
      context.addIssue({ code: 'custom', path: ['providerRequests', index], message: 'Provider requests must be distinct and ordered by provider and request ID' })
    }
  }
})

export const candidateCompanyProviderIdentitySchema = z.object({
  tenantId: scopedIdSchema,
  providerId: scopedIdSchema,
  state: qualificationFactStateSchema,
  confidence: z.number().finite().min(0).max(1).optional(),
  providerCompanyId: scopedIdSchema.optional(),
  providerListingId: scopedIdSchema.optional(),
  providerTradeBuyerId: scopedIdSchema.optional(),
  evidenceRefs: evidenceRefsSchema(0, 100),
  derivation: z.object({
    ruleId: scopedIdSchema,
    inputEvidenceRefs: evidenceRefsSchema(1, 100),
  }).strict().optional(),
  contradiction: z.object({
    evidenceRefs: evidenceRefsSchema(2, 100),
    reason: z.string().trim().min(1).max(1_000),
  }).strict().optional(),
  provenance: z.object({
    evidenceRefs: evidenceRefsSchema(1, 100),
  }).strict(),
}).strict().superRefine((identity, context) => {
  const hasProviderId = Boolean(identity.providerCompanyId || identity.providerListingId || identity.providerTradeBuyerId)
  if (!hasProviderId) context.addIssue({ code: 'custom', message: 'A provider identity requires a company, listing, or trade-buyer ID' })
  if (identity.state === 'UNKNOWN') {
    context.addIssue({ code: 'custom', path: ['state'], message: 'Provider identities cannot be UNKNOWN' })
  }
  if (identity.confidence === undefined) {
    context.addIssue({ code: 'custom', path: ['confidence'], message: 'Provider identities require evidence confidence' })
  }
  if (identity.evidenceRefs.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'Provider identities require evidence' })
  }
  identity.evidenceRefs.forEach((reference, index) => {
    if (!containsReference(identity.provenance.evidenceRefs, reference)) {
      context.addIssue({ code: 'custom', path: ['evidenceRefs', index], message: 'Provider identity evidence must be included in its provenance' })
    }
  })
  if (identity.state === 'INFERRED' && !identity.derivation) {
    context.addIssue({ code: 'custom', path: ['derivation'], message: 'INFERRED provider identities require derivation metadata' })
  }
  if (identity.state !== 'INFERRED' && identity.derivation) {
    context.addIssue({ code: 'custom', path: ['derivation'], message: 'Only INFERRED provider identities can carry derivation metadata' })
  }
  if (identity.state === 'CONTRADICTED' && !identity.contradiction) {
    context.addIssue({ code: 'custom', path: ['contradiction'], message: 'CONTRADICTED provider identities require contradiction metadata' })
  }
  if (identity.state !== 'CONTRADICTED' && identity.contradiction) {
    context.addIssue({ code: 'custom', path: ['contradiction'], message: 'Only CONTRADICTED provider identities can carry contradiction metadata' })
  }
  ;[...(identity.derivation?.inputEvidenceRefs ?? []), ...(identity.contradiction?.evidenceRefs ?? [])].forEach((reference, index) => {
    if (!containsReference(identity.evidenceRefs, reference)) {
      context.addIssue({ code: 'custom', path: ['evidenceRefs', index], message: 'Provider identity derivation and contradiction evidence must be included in identity evidence' })
    }
  })
})

const candidateFactValueSchema = z.union([z.string().trim().min(1).max(10_000), z.number().finite(), z.boolean(), z.null()])

export const candidateCompanyFactSchema = z.object({
  key: z.string().trim().min(1).max(128),
  state: qualificationFactStateSchema,
  value: candidateFactValueSchema.optional(),
  evidenceRefs: evidenceRefsSchema(0, 100),
  explanation: z.string().trim().min(1).max(1_000),
  derivation: z.object({
    ruleId: scopedIdSchema,
    inputEvidenceRefs: evidenceRefsSchema(1, 100),
  }).strict().optional(),
  contradiction: z.object({
    evidenceRefs: evidenceRefsSchema(2, 100),
    reason: z.string().trim().min(1).max(1_000),
  }).strict().optional(),
}).strict().superRefine((fact, context) => {
  if ((fact.state === 'OBSERVED' || fact.state === 'INFERRED') && fact.value === undefined) {
    context.addIssue({ code: 'custom', path: ['value'], message: `${fact.state} facts require a value` })
  }
  if (fact.state === 'UNKNOWN' && fact.value !== undefined) {
    context.addIssue({ code: 'custom', path: ['value'], message: 'UNKNOWN facts cannot carry a value' })
  }
  if (fact.state === 'OBSERVED' && fact.evidenceRefs.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceRefs'], message: 'OBSERVED facts require evidence' })
  }
  if (fact.state === 'INFERRED' && !fact.derivation) {
    context.addIssue({ code: 'custom', path: ['derivation'], message: 'INFERRED facts require derivation metadata' })
  }
  if (fact.state !== 'INFERRED' && fact.derivation) {
    context.addIssue({ code: 'custom', path: ['derivation'], message: 'Only INFERRED facts can carry derivation metadata' })
  }
  if (fact.state === 'CONTRADICTED' && !fact.contradiction) {
    context.addIssue({ code: 'custom', path: ['contradiction'], message: 'CONTRADICTED facts require contradiction metadata' })
  }
  if (fact.state !== 'CONTRADICTED' && fact.contradiction) {
    context.addIssue({ code: 'custom', path: ['contradiction'], message: 'Only CONTRADICTED facts can carry contradiction metadata' })
  }
  const supplementalReferences = [
    ...(fact.derivation?.inputEvidenceRefs ?? []),
    ...(fact.contradiction?.evidenceRefs ?? []),
  ]
  supplementalReferences.forEach((reference, index) => {
    if (!containsReference(fact.evidenceRefs, reference)) {
      context.addIssue({ code: 'custom', path: ['evidenceRefs', index], message: 'Derivation and contradiction evidence must be included in fact evidence' })
    }
  })
})

const candidateCompanyConflictSchema = z.object({
  field: z.string().trim().min(1).max(128),
  severity: z.enum(['low', 'medium', 'high']),
  resolution: z.enum(['visible', 'needs_enrichment', 'irreconcilable']),
  evidenceRefs: evidenceRefsSchema(2, 100),
  explanation: z.string().trim().min(1).max(1_000),
}).strict()

export const canonicalCandidateCompanySchema = z.object({
  schemaVersion: z.literal('candidate-company/v1'),
  id: candidateCompanyIdSchema,
  fingerprint: sha256Schema,
  tenantId: scopedIdSchema,
  // This is an opaque pointer scoped by the candidate tenant, not a global identity or merge directive.
  resolvedCompanyId: scopedIdSchema.optional(),
  discoveryRunId: discoveryRunIdSchema,
  discoveredAt: dateTimeSchema,
  providerIdentities: z.array(candidateCompanyProviderIdentitySchema).min(1).max(100),
  facts: z.array(candidateCompanyFactSchema).min(1).max(1_000),
  conflicts: z.array(candidateCompanyConflictSchema).max(100),
  provenance: z.object({
    tenantId: scopedIdSchema,
    discoveryRunId: discoveryRunIdSchema,
    evidenceRefs: evidenceRefsSchema(1, 1_000),
  }).strict(),
  warnings: canonicalWarningsSchema,
}).strict().superRefine((candidate, context) => {
  const ensureCandidateReference = (reference: z.infer<typeof discoveryEvidenceReferenceSchema>, path: (string | number)[]) => {
    if (reference.tenantId !== candidate.tenantId) {
      context.addIssue({ code: 'custom', path: [...path, 'tenantId'], message: 'Candidate evidence tenant must match candidate tenant' })
    }
    if (!containsReference(candidate.provenance.evidenceRefs, reference)) {
      context.addIssue({ code: 'custom', path, message: 'Candidate evidence must be included in candidate provenance' })
    }
  }
  candidate.providerIdentities.forEach((identity, index) => {
    if (identity.tenantId !== candidate.tenantId) context.addIssue({ code: 'custom', path: ['providerIdentities', index, 'tenantId'], message: 'Provider identity tenant must match candidate tenant' })
    identity.provenance.evidenceRefs.forEach((reference, referenceIndex) => ensureCandidateReference(reference, ['providerIdentities', index, 'provenance', 'evidenceRefs', referenceIndex]))
  })
  for (let index = 1; index < candidate.providerIdentities.length; index += 1) {
    const previous = candidate.providerIdentities[index - 1]!
    const current = candidate.providerIdentities[index]!
    const previousKey = canonicalTupleKey(previous.tenantId, previous.providerId, previous.providerCompanyId ?? '', previous.providerListingId ?? '', previous.providerTradeBuyerId ?? '')
    const currentKey = canonicalTupleKey(current.tenantId, current.providerId, current.providerCompanyId ?? '', current.providerListingId ?? '', current.providerTradeBuyerId ?? '')
    if (compareCodeUnits(previousKey, currentKey) >= 0) context.addIssue({ code: 'custom', path: ['providerIdentities', index], message: 'Provider identities must be distinct and ordered' })
  }
  if (candidate.provenance.tenantId !== candidate.tenantId) context.addIssue({ code: 'custom', path: ['provenance', 'tenantId'], message: 'Candidate provenance tenant must match candidate tenant' })
  if (candidate.provenance.discoveryRunId !== candidate.discoveryRunId) context.addIssue({ code: 'custom', path: ['provenance', 'discoveryRunId'], message: 'Candidate provenance run must match candidate discovery run' })
  candidate.facts.forEach((fact, index) => fact.evidenceRefs.forEach((reference, referenceIndex) => ensureCandidateReference(reference, ['facts', index, 'evidenceRefs', referenceIndex])))
  candidate.conflicts.forEach((conflict, index) => conflict.evidenceRefs.forEach((reference, referenceIndex) => ensureCandidateReference(reference, ['conflicts', index, 'evidenceRefs', referenceIndex])))
  candidate.provenance.evidenceRefs.forEach((reference, index) => {
    if (reference.tenantId !== candidate.tenantId) context.addIssue({ code: 'custom', path: ['provenance', 'evidenceRefs', index, 'tenantId'], message: 'Candidate provenance evidence tenant must match candidate tenant' })
  })
  for (let index = 1; index < candidate.facts.length; index += 1) {
    if (compareCodeUnits(candidate.facts[index - 1]!.key, candidate.facts[index]!.key) >= 0) context.addIssue({ code: 'custom', path: ['facts', index], message: 'Facts must be distinct and ordered by key' })
  }
  for (let index = 1; index < candidate.conflicts.length; index += 1) {
    if (compareCodeUnits(candidate.conflicts[index - 1]!.field, candidate.conflicts[index]!.field) >= 0) context.addIssue({ code: 'custom', path: ['conflicts', index], message: 'Conflicts must be distinct and ordered by field' })
  }
})

export type RawDiscoveryEvidence = z.infer<typeof rawDiscoveryEvidenceSchema>
export type DiscoveryRunDefinition = z.infer<typeof discoveryRunDefinitionSchema>
export type CandidateCompanyProviderIdentity = z.infer<typeof candidateCompanyProviderIdentitySchema>
export type CandidateCompanyFact = z.infer<typeof candidateCompanyFactSchema>
export type CanonicalCandidateCompany = z.infer<typeof canonicalCandidateCompanySchema>
