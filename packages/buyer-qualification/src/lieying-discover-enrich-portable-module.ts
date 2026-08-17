import { isDeepStrictEqual } from 'node:util'

import { ZodError } from 'zod'
import {
  agentSkillResultSchema,
  buyerSearchStrategySchema,
  canonicalCandidateCompanySchema,
  computeAgentCanonicalFingerprint,
  lieyingBuyerSearchResponseSchema,
  lieyingCandidateCompanySetArtifactSchema,
  lieyingContactEnrichmentResponseSchema,
  lieyingDiscoverBuyersInputSchema,
  lieyingEnrichedContactSetArtifactSchema,
  lieyingEnrichBuyerContactsInputSchema,
  lieyingVerifiedCompanyIdentityArtifactSchema,
  sanitizeAgentErrorMessage,
  type AgentEvidenceRef,
  type LieyingBuyerSearchResponse,
  type LieyingCandidateCompanySetArtifact,
  type LieyingContactEnrichmentResponse,
  type LieyingDiscoverBuyersInput,
  type LieyingEnrichBuyerContactsInput,
} from '@aivoya/contracts'
import {
  PortableCaseReadError,
  preparedAgentExecutionSchema,
  type PortableAgentModule,
  type PortableArtifactIdentity,
  type PortableExecutionContext,
  type PortableModuleInvocation,
  type PortableReadPorts,
  type PreparedAgentArtifact,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'

import {
  discoverLieyingBuyers,
  enrichLieyingBuyerContacts,
  type LieyingSuppressionFact,
} from './lieying-discover-enrich-core.js'

export const LIEYING_DISCOVER_ENRICH_PORTABLE_MODULE_VERSION = 'lieying-discover-enrich-portable/1' as const
export const LIEYING_DISCOVER_ENRICH_PORTABLE_SKILL_IDS = Object.freeze([
  'lieying/discover-buyers',
  'lieying/enrich-buyer-contacts',
] as const)

const DETERMINISTIC_TELEMETRY = {
  durationMs: 0,
  toolCalls: 0,
  modelVersion: 'lieying-discover-enrich-deterministic/1',
  promptVersion: 'none/1',
} as const

type SupportedSkill = typeof LIEYING_DISCOVER_ENRICH_PORTABLE_SKILL_IDS[number]

class LieyingDiscoverEnrichError extends Error {
  constructor(readonly code: string, message: string) {
    super(`${code}:${message}`)
    this.name = 'LieyingDiscoverEnrichError'
  }
}

function isSupportedSkill(value: unknown): value is SupportedSkill {
  return LIEYING_DISCOVER_ENRICH_PORTABLE_SKILL_IDS.includes(value as SupportedSkill)
}

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareUtf16)
}

function sameIdentity(left: PortableArtifactIdentity, right: PortableArtifactIdentity): boolean {
  return left.artifactId === right.artifactId
    && left.artifactType === right.artifactType
    && left.schemaVersion === right.schemaVersion
    && left.version === right.version
    && left.fingerprint === right.fingerprint
    && left.contentFingerprint === right.contentFingerprint
    && left.tenantId === right.tenantId
    && left.entityId === right.entityId
}

function failedExecution(
  context: PortableExecutionContext,
  skillId: SupportedSkill,
  code: string,
  message: string,
): PreparedAgentExecution {
  const result = agentSkillResultSchema.parse({
    status: 'failed',
    skillId,
    data: { reasonCode: code.slice(0, 256), summary: 'Lieying normalized discovery/enrichment input was rejected safely.', evidenceIds: [] },
    evidenceRefs: [],
    telemetry: DETERMINISTIC_TELEMETRY,
    nextHandoffs: [],
    error: { code: code.slice(0, 64), message: sanitizeAgentErrorMessage(message).slice(0, 2_000), retryable: false },
  })
  return preparedAgentExecutionSchema.parse({
    tenantId: context.tenantId,
    result,
    artifacts: [],
    domainMutations: [],
    evidenceProjections: [],
  })
}

function stoppedExecution(context: PortableExecutionContext, skillId: SupportedSkill, reasonCode: string, warning: string, suppression?: LieyingSuppressionFact): PreparedAgentExecution {
  const result = agentSkillResultSchema.parse({
    status: 'stopped',
    skillId,
    data: {
      reasonCode,
      summary: `Lieying ${skillId.slice('lieying/'.length)} stopped without side effects.`,
      evidenceIds: [],
      ...(suppression ? { suppression: { state: suppression.state, evidenceIds: sortedUnique(suppression.evidenceIds) } } : {}),
    },
    evidenceRefs: [],
    telemetry: DETERMINISTIC_TELEMETRY,
    nextHandoffs: [],
  })
  void warning
  return preparedAgentExecutionSchema.parse({ tenantId: context.tenantId, result, artifacts: [], domainMutations: [], evidenceProjections: [] })
}

function diagnosticExecution(
  context: PortableExecutionContext,
  skillId: SupportedSkill,
  evidenceRefs: readonly AgentEvidenceRef[],
  reasonCode: string,
  summary: string,
  suppression?: LieyingSuppressionFact,
): PreparedAgentExecution {
  const refs = [...evidenceRefs].sort((left, right) => compareUtf16(left.id, right.id))
  const result = agentSkillResultSchema.parse({
    status: 'needs_review',
    skillId,
    data: {
      reasonCode,
      summary,
      evidenceIds: refs.map(({ id }) => id),
      ...(suppression ? { suppression: { state: suppression.state, evidenceIds: sortedUnique(suppression.evidenceIds) } } : {}),
    },
    evidenceRefs: refs,
    telemetry: DETERMINISTIC_TELEMETRY,
    nextHandoffs: [],
  })
  return preparedAgentExecutionSchema.parse({ tenantId: context.tenantId, result, artifacts: [], domainMutations: [], evidenceProjections: refs })
}

function assertOutputArtifactFingerprint(artifact: Record<string, unknown>): void {
  const content = { ...artifact }
  for (const key of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) delete content[key]
  const expected = computeAgentCanonicalFingerprint(content)
  if (artifact.fingerprint !== expected || artifact.contentFingerprint !== expected) {
    throw new LieyingDiscoverEnrichError('LIEYING_OUTPUT_FINGERPRINT_MISMATCH', 'output artifact native/content fingerprint is invalid')
  }
}

function completedExecution(
  context: PortableExecutionContext,
  skillId: SupportedSkill,
  artifact: LieyingCandidateCompanySetArtifact | NonNullable<ReturnType<typeof enrichLieyingBuyerContacts>['artifact']>,
  evidenceRefs: readonly AgentEvidenceRef[],
): PreparedAgentExecution {
  const canonical = structuredClone(artifact) as Record<string, unknown>
  assertOutputArtifactFingerprint(canonical)
  const parsedArtifact = skillId === 'lieying/discover-buyers'
    ? lieyingCandidateCompanySetArtifactSchema.parse(canonical)
    : lieyingEnrichedContactSetArtifactSchema.parse(canonical)
  if (parsedArtifact.tenantId !== context.tenantId) throw new LieyingDiscoverEnrichError('LIEYING_SCOPE_MISMATCH', 'output artifact tenant differs from run context')
  const ids = sortedUnique(parsedArtifact.evidenceIds)
  const refsById = new Map(evidenceRefs.map((ref) => [ref.id, ref]))
  if (ids.length !== parsedArtifact.evidenceIds.length || ids.some((id, index) => id !== parsedArtifact.evidenceIds[index])) throw new LieyingDiscoverEnrichError('LIEYING_EVIDENCE_CLOSURE', 'output artifact evidence IDs must be sorted and unique')
  const projected = ids.map((id) => {
    const ref = refsById.get(id)
    if (!ref) throw new LieyingDiscoverEnrichError('LIEYING_EVIDENCE_CLOSURE', 'output artifact references undeclared evidence')
    return structuredClone(ref)
  })
  const preparedArtifact: PreparedAgentArtifact = {
    artifactId: parsedArtifact.artifactId,
    entityId: parsedArtifact.entityId,
    artifactType: parsedArtifact.artifactType,
    schemaVersion: parsedArtifact.schemaVersion,
    version: parsedArtifact.version,
    fingerprint: parsedArtifact.fingerprint,
    canonicalJson: canonical,
    evidenceIds: ids,
  }
  const data = skillId === 'lieying/discover-buyers'
    ? {
      artifact: canonical,
      discoveryRunId: (parsedArtifact as LieyingCandidateCompanySetArtifact).discoveryRunId,
      warnings: [...parsedArtifact.warnings],
    }
    : {
      artifact: canonical,
      resolvedCompanyId: (parsedArtifact as NonNullable<ReturnType<typeof enrichLieyingBuyerContacts>['artifact']>).resolvedCompanyId,
      warnings: [...parsedArtifact.warnings],
    }
  const result = agentSkillResultSchema.parse({
    status: 'completed',
    skillId,
    data,
    evidenceRefs: projected,
    telemetry: DETERMINISTIC_TELEMETRY,
    nextHandoffs: [skillId === 'lieying/discover-buyers' ? 'lieying/verify-company-identity' : 'zhiyin/score-buyer-opportunity'],
  })
  return preparedAgentExecutionSchema.parse(JSON.parse(JSON.stringify({
    tenantId: context.tenantId,
    result,
    artifacts: [preparedArtifact],
    domainMutations: [],
    evidenceProjections: projected,
  })))
}

async function assertDeclaredEvidence(
  context: PortableExecutionContext,
  refs: readonly AgentEvidenceRef[],
  ports: PortableReadPorts,
): Promise<void> {
  for (const ref of refs) {
    const stored = await ports.readEvidence(ref.id)
    if (!isDeepStrictEqual(stored, ref) || stored.tenantId !== context.tenantId) {
      throw new LieyingDiscoverEnrichError('LIEYING_EVIDENCE_CONTENT_MISMATCH', 'read evidence differs from full declared EvidenceRef')
    }
  }
}

function assertResponseFingerprint(response: Record<string, unknown>): void {
  const content = { ...response }
  delete content.responseFingerprint
  if (response.responseFingerprint !== computeAgentCanonicalFingerprint(content)) {
    throw new LieyingDiscoverEnrichError('LIEYING_RESPONSE_FINGERPRINT_MISMATCH', 'normalized response fingerprint is invalid')
  }
}

async function readStrategy(
  context: PortableExecutionContext,
  input: LieyingDiscoverBuyersInput,
  ports: PortableReadPorts,
): Promise<{ strategy: ReturnType<typeof buyerSearchStrategySchema.parse>; evidenceIds: string[] }> {
  const identity = input.data.strategyArtifact
  if (identity.tenantId !== context.tenantId) throw new LieyingDiscoverEnrichError('LIEYING_STRATEGY_SCOPE_MISMATCH', 'strategy artifact tenant differs from run context')
  const resolved = await ports.readArtifact(identity)
  if (!sameIdentity(identity, resolved.identity)) throw new LieyingDiscoverEnrichError('LIEYING_STRATEGY_IDENTITY_MISMATCH', 'read strategy identity differs from requested full identity')
  if (computeAgentCanonicalFingerprint(resolved.canonicalJson) !== identity.contentFingerprint) throw new LieyingDiscoverEnrichError('LIEYING_STRATEGY_CONTENT_FINGERPRINT_MISMATCH', 'strategy canonical content fingerprint changed')
  const raw = (resolved.canonicalJson.strategy ?? resolved.canonicalJson) as unknown
  const strategy = buyerSearchStrategySchema.parse(raw)
  if (strategy.tenantId !== context.tenantId || strategy.version !== identity.version || strategy.fingerprint !== identity.fingerprint || strategy.productProfileVersion !== context.productProfileVersion || strategy.productProfileFingerprint !== context.productProfileFingerprint) {
    throw new LieyingDiscoverEnrichError('LIEYING_STRATEGY_BINDING_MISMATCH', 'strategy payload does not bind to context or artifact identity')
  }
  if (identity.entityId !== strategy.productId) {
    throw new LieyingDiscoverEnrichError('LIEYING_STRATEGY_PRODUCT_MISMATCH', 'strategy artifact identity entity must equal the strategy product')
  }
  const evidenceIds = sortedUnique(resolved.evidenceIds)
  const strategyEvidenceIds = sortedUnique(strategy.evidenceRefs)
  if (evidenceIds.length !== resolved.evidenceIds.length
    || evidenceIds.some((id, index) => id !== resolved.evidenceIds[index])
    || strategyEvidenceIds.length !== evidenceIds.length
    || strategyEvidenceIds.some((id, index) => id !== evidenceIds[index])) {
    throw new LieyingDiscoverEnrichError('LIEYING_STRATEGY_EVIDENCE_CLOSURE', 'strategy artifact evidence wrapper does not close strategy evidenceRefs')
  }
  return { strategy, evidenceIds }
}

interface ExpectedResponseBinding {
  readonly fixtureId: string
  readonly adapterId: string
  readonly adapterVersion: string
  readonly policyVersion: string
  readonly providerId: string
  readonly providerRequestId: string
  readonly requestFingerprint: string
  readonly requestedAt: string
  readonly idempotencyKey: string
}

function assertExpectedResponseBinding(
  response: LieyingBuyerSearchResponse | LieyingContactEnrichmentResponse,
  expected: ExpectedResponseBinding,
): void {
  if (response.adapter.adapterId !== expected.adapterId
    || response.adapter.adapterVersion !== expected.adapterVersion
    || response.license.policyVersion !== expected.policyVersion
    || response.request.providerId !== expected.providerId
    || response.request.providerRequestId !== expected.providerRequestId
    || response.request.requestFingerprint !== expected.requestFingerprint
    || response.request.requestedAt !== expected.requestedAt
    || response.request.idempotencyKey !== expected.idempotencyKey) {
    throw new LieyingDiscoverEnrichError('LIEYING_RESPONSE_REQUEST_BINDING_MISMATCH', 'normalized response does not match the input-side expected request identity')
  }
}

async function readSearchResponses(
  context: PortableExecutionContext,
  input: LieyingDiscoverBuyersInput,
  ports: PortableReadPorts,
): Promise<LieyingBuyerSearchResponse[]> {
  const responses: LieyingBuyerSearchResponse[] = []
  for (const [index, fixtureId] of input.data.responseFixtureIds.entries()) {
    const expected = input.data.expectedResponses[index]!
    if (expected.fixtureId !== fixtureId) throw new LieyingDiscoverEnrichError('LIEYING_RESPONSE_REQUEST_BINDING_MISMATCH', 'expected response identity is not aligned with the requested fixture')
    const raw = await ports.readProviderFixture(fixtureId)
    assertResponseFingerprint(raw)
    const response = lieyingBuyerSearchResponseSchema.parse(raw)
    assertExpectedResponseBinding(response, expected)
    if (response.tenantId !== context.tenantId || response.strategyVersion !== input.data.strategyArtifact.version || response.strategyFingerprint !== input.data.strategyArtifact.fingerprint) throw new LieyingDiscoverEnrichError('LIEYING_RESPONSE_STRATEGY_BINDING_MISMATCH', 'search response is not bound to requested strategy')
    if (response.capturedAt > context.asOf) throw new LieyingDiscoverEnrichError('LIEYING_RESPONSE_CURRENTNESS_INVALID', 'response capturedAt is after explicit asOf')
    responses.push(response)
  }
  return responses
}

async function readVerifiedCompany(
  context: PortableExecutionContext,
  input: LieyingEnrichBuyerContactsInput,
  ports: PortableReadPorts,
): Promise<{ resolvedCompanyId: string; fingerprint: string; artifactId: string; evidenceIds: string[]; candidateId: string; candidateFingerprint: string }> {
  const identity = input.data.verifiedCompanyArtifact
  if (identity.tenantId !== context.tenantId) throw new LieyingDiscoverEnrichError('LIEYING_VERIFIED_SCOPE_MISMATCH', 'verified company artifact tenant differs from run context')
  const resolved = await ports.readArtifact(identity)
  if (!sameIdentity(identity, resolved.identity)) throw new LieyingDiscoverEnrichError('LIEYING_VERIFIED_IDENTITY_MISMATCH', 'read verified identity differs from requested full identity')
  if (computeAgentCanonicalFingerprint(resolved.canonicalJson) !== identity.contentFingerprint) throw new LieyingDiscoverEnrichError('LIEYING_VERIFIED_CONTENT_FINGERPRINT_MISMATCH', 'verified company canonical content fingerprint changed')
  const rawPayload = (resolved.canonicalJson.artifact ?? resolved.canonicalJson) as unknown
  const payload = lieyingVerifiedCompanyIdentityArtifactSchema.parse(rawPayload)
  const wrapperEvidenceIds = sortedUnique(resolved.evidenceIds)
  if (wrapperEvidenceIds.length !== resolved.evidenceIds.length || wrapperEvidenceIds.some((id, index) => id !== resolved.evidenceIds[index])) {
    throw new LieyingDiscoverEnrichError('LIEYING_VERIFIED_EVIDENCE_CLOSURE', 'verified company artifact evidence wrapper must be sorted and unique')
  }
  if (payload.tenantId !== context.tenantId || payload.artifactId !== identity.artifactId || payload.fingerprint !== identity.fingerprint || payload.entityId !== identity.entityId || payload.resolvedCompanyId !== identity.entityId || payload.evaluatedAt > context.asOf || payload.evidenceIds.length !== identity.evidenceIds.length || payload.evidenceIds.some((id, index) => id !== identity.evidenceIds[index]) || wrapperEvidenceIds.length !== identity.evidenceIds.length || wrapperEvidenceIds.some((id, index) => id !== identity.evidenceIds[index])) {
    throw new LieyingDiscoverEnrichError('LIEYING_VERIFIED_BINDING_MISMATCH', 'verified company payload does not bind to input identity/context')
  }
  return { resolvedCompanyId: payload.resolvedCompanyId, fingerprint: payload.fingerprint, artifactId: payload.artifactId, evidenceIds: [...payload.evidenceIds], candidateId: payload.candidateId, candidateFingerprint: payload.candidateFingerprint }
}

interface CandidateLineage {
  readonly canonicalDomain?: string
  readonly providerIdentityKeys: string[]
  readonly evidenceIds: string[]
}

/**
 * Resolve the trusted candidate lineage behind the verified identity. The
 * company domain and provider identity set come only from this lineage; the
 * caller can never self-report them.
 */
async function readCandidateLineage(
  context: PortableExecutionContext,
  input: LieyingEnrichBuyerContactsInput,
  verified: { candidateId: string; candidateFingerprint: string },
  ports: PortableReadPorts,
): Promise<CandidateLineage> {
  const identity = input.data.candidateArtifact
  if (identity.tenantId !== context.tenantId) throw new LieyingDiscoverEnrichError('LIEYING_LINEAGE_SCOPE_MISMATCH', 'candidate lineage artifact tenant differs from run context')
  const resolved = await ports.readArtifact(identity)
  if (!sameIdentity(identity, resolved.identity)) throw new LieyingDiscoverEnrichError('LIEYING_LINEAGE_IDENTITY_MISMATCH', 'read candidate lineage identity differs from requested full identity')
  if (computeAgentCanonicalFingerprint(resolved.canonicalJson) !== identity.contentFingerprint) throw new LieyingDiscoverEnrichError('LIEYING_LINEAGE_CONTENT_FINGERPRINT_MISMATCH', 'candidate lineage canonical content fingerprint changed')
  const rawPayload = (resolved.canonicalJson.candidate ?? resolved.canonicalJson) as unknown
  const candidate = canonicalCandidateCompanySchema.parse(rawPayload)
  if (candidate.tenantId !== context.tenantId
    || candidate.id !== verified.candidateId
    || candidate.fingerprint !== verified.candidateFingerprint
    || candidate.id !== identity.entityId
    || candidate.fingerprint !== identity.fingerprint) {
    throw new LieyingDiscoverEnrichError('LIEYING_LINEAGE_BINDING_MISMATCH', 'candidate lineage does not bind to the verified company identity')
  }
  const lineageEvidence = sortedUnique(candidate.provenance.evidenceRefs.map(({ rawEvidenceId }) => rawEvidenceId))
  if (lineageEvidence.length !== identity.rawEvidenceIds.length || lineageEvidence.some((id, index) => id !== identity.rawEvidenceIds[index])) {
    throw new LieyingDiscoverEnrichError('LIEYING_LINEAGE_EVIDENCE_CLOSURE', 'candidate lineage identity does not close over candidate provenance evidence')
  }
  const domains = sortedUnique(candidate.facts
    .filter((fact) => fact.key.toLowerCase().includes('domain') && (fact.state === 'OBSERVED' || fact.state === 'INFERRED') && typeof fact.value === 'string')
    .map((fact) => String(fact.value).toLowerCase()))
  if (domains.length > 1) throw new LieyingDiscoverEnrichError('LIEYING_LINEAGE_DOMAIN_CONFLICT', 'candidate lineage carries conflicting canonical domains')
  const providerIdentityKeys = sortedUnique(candidate.providerIdentities.flatMap((providerIdentity) => [
    providerIdentity.providerCompanyId,
    providerIdentity.providerListingId,
    providerIdentity.providerTradeBuyerId,
  ].filter((value): value is string => Boolean(value)).map((value) => `${providerIdentity.providerId}:${value}`)))
  if (providerIdentityKeys.length === 0) throw new LieyingDiscoverEnrichError('LIEYING_LINEAGE_IDENTITY_SET_MISSING', 'candidate lineage carries no provider identity set')
  return { ...(domains[0] ? { canonicalDomain: domains[0] } : {}), providerIdentityKeys, evidenceIds: lineageEvidence }
}

async function readContactResponse(
  context: PortableExecutionContext,
  input: LieyingEnrichBuyerContactsInput,
  verified: { resolvedCompanyId: string; fingerprint: string },
  lineage: CandidateLineage,
  ports: PortableReadPorts,
): Promise<LieyingContactEnrichmentResponse> {
  if (input.data.responseFixtureIds.length !== 1) throw new LieyingDiscoverEnrichError('LIEYING_CONTACT_RESPONSE_INVALID', 'exactly one normalized contact response is required')
  const expected = input.data.expectedResponse
  if (expected.fixtureId !== input.data.responseFixtureIds[0]) throw new LieyingDiscoverEnrichError('LIEYING_RESPONSE_REQUEST_BINDING_MISMATCH', 'expected response identity is not aligned with the requested fixture')
  const raw = await ports.readProviderFixture(input.data.responseFixtureIds[0]!)
  assertResponseFingerprint(raw)
  const response = lieyingContactEnrichmentResponseSchema.parse(raw)
  assertExpectedResponseBinding(response, expected)
  if (response.strategyVersion !== expected.strategyVersion || response.strategyFingerprint !== expected.strategyFingerprint) {
    throw new LieyingDiscoverEnrichError('LIEYING_RESPONSE_REQUEST_BINDING_MISMATCH', 'contact response is not bound to the expected strategy version/fingerprint')
  }
  if (response.tenantId !== context.tenantId || response.verifiedCompanyId !== verified.resolvedCompanyId || response.verifiedCompanyFingerprint !== verified.fingerprint) throw new LieyingDiscoverEnrichError('LIEYING_RESPONSE_COMPANY_BINDING_MISMATCH', 'contact response is not bound to verified company identity')
  if (response.companyDomain !== undefined && response.companyDomain !== lineage.canonicalDomain) throw new LieyingDiscoverEnrichError('LIEYING_RESPONSE_COMPANY_BINDING_MISMATCH', 'contact response domain differs from the trusted candidate lineage')
  if (response.capturedAt > context.asOf) throw new LieyingDiscoverEnrichError('LIEYING_RESPONSE_CURRENTNESS_INVALID', 'contact response capturedAt is after explicit asOf')
  return response
}

async function prepareDiscover(context: PortableExecutionContext, input: LieyingDiscoverBuyersInput, ports: PortableReadPorts): Promise<PreparedAgentExecution> {
  const strategy = await readStrategy(context, input, ports)
  const responses = await readSearchResponses(context, input, ports)
  const responseRefs = responses.flatMap((response) => response.evidenceRefs)
  const refsById = new Map([...input.evidenceRefs, ...responseRefs].map((ref) => [ref.id, ref]))
  if (refsById.size !== input.evidenceRefs.length || input.evidenceRefs.some((ref) => !refsById.has(ref.id))) throw new LieyingDiscoverEnrichError('LIEYING_EVIDENCE_CLOSURE', 'input evidenceRefs are not unique')
  await assertDeclaredEvidence(context, input.evidenceRefs, ports)
  for (const id of strategy.evidenceIds) {
    if (!refsById.has(id)) throw new LieyingDiscoverEnrichError('LIEYING_EVIDENCE_CLOSURE', 'strategy wrapper evidence is not declared as a full input EvidenceRef')
  }
  for (const response of responses) for (const ref of response.evidenceRefs) {
    const declared = input.evidenceRefs.find((candidate) => candidate.id === ref.id)
    if (!declared || !isDeepStrictEqual(declared, ref)) throw new LieyingDiscoverEnrichError('LIEYING_EVIDENCE_CONTENT_MISMATCH', 'response evidence differs from full declared EvidenceRef')
  }
  const result = discoverLieyingBuyers({ context, strategy: strategy.strategy, responses, budget: input.data.budget })
  if (result.status === 'stopped') return stoppedExecution(context, 'lieying/discover-buyers', result.reasonCode ?? 'discovery_stopped', result.warnings.join(';'))
  const refs = result.evidenceIds.map((id) => refsById.get(id)).filter((ref): ref is AgentEvidenceRef => Boolean(ref))
  if (refs.length !== result.evidenceIds.length) throw new LieyingDiscoverEnrichError('LIEYING_EVIDENCE_CLOSURE', 'discovery result references undeclared evidence')
  if (result.status === 'needs_review') return diagnosticExecution(context, 'lieying/discover-buyers', refs, result.reasonCode ?? 'discovery_requires_review', 'Normalized buyer discovery requires human review before Verify.')
  if (!result.artifact) throw new LieyingDiscoverEnrichError('LIEYING_OUTPUT_MISSING', 'completed discovery core returned no artifact')
  return completedExecution(context, 'lieying/discover-buyers', result.artifact, refs)
}

async function prepareEnrich(context: PortableExecutionContext, input: LieyingEnrichBuyerContactsInput, ports: PortableReadPorts): Promise<PreparedAgentExecution> {
  const verified = await readVerifiedCompany(context, input, ports)
  const lineage = await readCandidateLineage(context, input, verified, ports)
  const response = await readContactResponse(context, input, verified, lineage, ports)
  const refsById = new Map(input.evidenceRefs.map((ref) => [ref.id, ref]))
  await assertDeclaredEvidence(context, input.evidenceRefs, ports)
  for (const ref of response.evidenceRefs) {
    const declared = refsById.get(ref.id)
    if (!declared || !isDeepStrictEqual(declared, ref)) throw new LieyingDiscoverEnrichError('LIEYING_EVIDENCE_CONTENT_MISMATCH', 'contact response evidence differs from full declared EvidenceRef')
  }
  const verifiedEvidenceRefs = verified.evidenceIds.map((id) => refsById.get(id)).filter((ref): ref is AgentEvidenceRef => Boolean(ref))
  if (verifiedEvidenceRefs.length !== verified.evidenceIds.length) throw new LieyingDiscoverEnrichError('LIEYING_VERIFIED_EVIDENCE_CLOSURE', 'verified company artifact references undeclared evidence')
  const lineageEvidenceRefs = lineage.evidenceIds.map((id) => refsById.get(id)).filter((ref): ref is AgentEvidenceRef => Boolean(ref))
  if (lineageEvidenceRefs.length !== lineage.evidenceIds.length) throw new LieyingDiscoverEnrichError('LIEYING_LINEAGE_EVIDENCE_CLOSURE', 'candidate lineage evidence references undeclared evidence')
  if (input.data.suppression) {
    for (const id of input.data.suppression.evidenceIds) {
      if (!refsById.has(id)) throw new LieyingDiscoverEnrichError('LIEYING_EVIDENCE_CLOSURE', 'suppression evidence is not declared as a full input EvidenceRef')
    }
  }
  const result = enrichLieyingBuyerContacts({
    context,
    verifiedCompanyArtifact: {
      artifactId: verified.artifactId,
      fingerprint: verified.fingerprint,
      resolvedCompanyId: verified.resolvedCompanyId,
      evidenceIds: verified.evidenceIds,
      lineageEvidenceIds: lineage.evidenceIds,
      ...(lineage.canonicalDomain ? { canonicalDomain: lineage.canonicalDomain } : {}),
      providerIdentityKeys: lineage.providerIdentityKeys,
    },
    response,
    evidenceRefs: input.evidenceRefs,
    ...(input.data.suppression ? { suppression: input.data.suppression } : {}),
  })
  if (result.status === 'stopped') return stoppedExecution(context, 'lieying/enrich-buyer-contacts', result.reasonCode ?? 'enrichment_stopped', result.warnings.join(';'), result.suppression)
  const refs = result.evidenceIds.map((id) => refsById.get(id)).filter((ref): ref is AgentEvidenceRef => Boolean(ref))
  if (refs.length !== result.evidenceIds.length) throw new LieyingDiscoverEnrichError('LIEYING_EVIDENCE_CLOSURE', 'enrichment result references undeclared evidence')
  if (result.status === 'needs_review') return diagnosticExecution(context, 'lieying/enrich-buyer-contacts', refs, result.reasonCode ?? 'enrichment_requires_review', 'Normalized contact enrichment requires human review before scoring.', result.suppression)
  if (!result.artifact) throw new LieyingDiscoverEnrichError('LIEYING_OUTPUT_MISSING', 'completed enrichment core returned no artifact')
  return completedExecution(context, 'lieying/enrich-buyer-contacts', result.artifact, refs)
}

function fallbackSkill(invocation?: PortableModuleInvocation): SupportedSkill {
  return invocation?.skillId === 'lieying/enrich-buyer-contacts' ? 'lieying/enrich-buyer-contacts' : 'lieying/discover-buyers'
}

/**
 * Portable Lieying P2 adapter. It reads immutable strategy/company artifacts,
 * full EvidenceRefs, and normalized provider fixtures only. It has no clock,
 * environment, network, provider SDK, database, mutation, or dispatch path.
 */
export function createLieyingDiscoverEnrichPortableModule(): PortableAgentModule {
  return {
    agentId: 'lieying',
    moduleVersion: LIEYING_DISCOVER_ENRICH_PORTABLE_MODULE_VERSION,
    skillIds: LIEYING_DISCOVER_ENRICH_PORTABLE_SKILL_IDS,
    async prepare(context, input, ports, invocation): Promise<PreparedAgentExecution> {
      const skillId = fallbackSkill(invocation)
      if (!invocation || invocation.agentId !== 'lieying' || !isSupportedSkill(invocation.skillId)) {
        return failedExecution(context, skillId, 'LIEYING_INVOCATION_INVALID', 'requested portable invocation is missing or not a Lieying P2 Skill')
      }
      if (invocation.skillId === 'lieying/discover-buyers') {
        try {
          const parsed = lieyingDiscoverBuyersInputSchema.parse(input)
          return await prepareDiscover(context, parsed, ports)
        } catch (error) {
          if (error instanceof LieyingDiscoverEnrichError || error instanceof ZodError || error instanceof PortableCaseReadError) {
            return failedExecution(context, skillId, error instanceof LieyingDiscoverEnrichError ? error.code : 'LIEYING_INPUT_INVALID', error instanceof Error ? error.message : 'invalid discovery input')
          }
          throw error
        }
      }
      try {
        const parsed = lieyingEnrichBuyerContactsInputSchema.parse(input)
        return await prepareEnrich(context, parsed, ports)
      } catch (error) {
        if (error instanceof LieyingDiscoverEnrichError || error instanceof ZodError || error instanceof PortableCaseReadError) {
          return failedExecution(context, skillId, error instanceof LieyingDiscoverEnrichError ? error.code : 'LIEYING_INPUT_INVALID', error instanceof Error ? error.message : 'invalid enrichment input')
        }
        throw error
      }
    },
  }
}

export const lieyingDiscoverEnrichPortableModule = createLieyingDiscoverEnrichPortableModule()
