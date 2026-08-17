import { isDeepStrictEqual } from 'node:util'

import { ZodError, z } from 'zod'
import {
  agentEvidenceRefSchema,
  canonicalCandidateCompanySchema,
  computeAgentCanonicalFingerprint,
  rawDiscoveryEvidenceSchema,
  sanitizeAgentErrorMessage,
  type AgentEvidenceRef,
  type AgentSkillResult,
  type CanonicalCandidateCompany,
  type RawDiscoveryEvidence,
} from '@aivoya/contracts'
import {
  preparedAgentExecutionSchema,
  PortableCaseReadError,
  type PortableAgentModule,
  type PortableExecutionContext,
  type PortableReadPorts,
  type PreparedAgentArtifact,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'

import {
  BUYER_DISCOVERY_RUN_SCHEMA_VERSION,
  LIEYING_DISCOVER_BUYERS_SKILL_ID,
  LIEYING_VERIFY_COMPANY_IDENTITY_SKILL_ID,
  LIEYING_VERIFY_MODULE_VERSION,
  lieyingDiscoverBuyersInputSchema,
  lieyingDiscoverBuyersResultSchema,
  lieyingVerifyCompanyIdentityInputSchema,
  lieyingVerifyCompanyIdentityResultSchema,
  type LieyingVerifyCompanyIdentityResult,
  type LieyingCandidateArtifactIdentity,
} from '@aivoya/contracts'
import {
  discoverBuyerCandidates,
  type LieyingDiscoveryDecision,
  type LieyingDiscoveryProduced,
  type LieyingDiscoveryProviderResponse,
} from './lieying-discovery-core.js'
import {
  mapCandidateCompanyToQualificationV21Identity,
  CandidateCompanyIdentityMappingError,
} from './candidate-company-identity-mapper.js'
import { QUALIFICATION_V21_MODEL_FINGERPRINT } from './qualification-v2-1.js'
import {
  evaluateLieyingCompanyIdentity,
  routeLieyingCompanyIdentity,
  type ExplicitBusinessClosedBlocker,
  type LieyingCompanyIdentityDecision,
  type LieyingCompanyIdentityEvaluation,
} from './lieying-company-identity-core.js'

export const LIEYING_VERIFY_PORTABLE_MODULE_VERSION = LIEYING_VERIFY_MODULE_VERSION
export const LIEYING_VERIFY_PORTABLE_ADAPTER_ID = 'lieying.candidate-company-store/1'

/**
 * One module serves the whole Agent, so its version names the module rather than any single Skill.
 * It moved off the verification Skill's own version when discovery joined; a version that names one
 * Skill would be a lie about what the module now covers.
 */
export const LIEYING_PORTABLE_MODULE_VERSION = 'lieying-agent-module/2'

const DETERMINISTIC_TELEMETRY = {
  durationMs: 0,
  toolCalls: 0,
  modelVersion: 'lieying-verify-company-identity/1',
  promptVersion: 'none/1',
} as const

const candidateArtifactFixtureSchema = z.object({
  candidate: canonicalCandidateCompanySchema,
  evidence: z.array(rawDiscoveryEvidenceSchema).min(1).max(1_000),
  explicitBusinessClosed: z.object({
    state: z.enum(['OBSERVED', 'INFERRED', 'UNKNOWN', 'CONTRADICTED', 'STALE']),
    evidenceIds: z.array(z.string().trim().min(1).max(256)).max(100),
    explanation: z.string().trim().min(1).max(1_000).optional(),
  }).strict().optional(),
}).strict()

class LieyingPortableFixtureError extends Error {
  constructor(readonly code: string, message: string) {
    super(`${code}:${message}`)
    this.name = 'LieyingPortableFixtureError'
  }
}

/**
 * Bind the public result artifact to the exact prepared artifact before the
 * shared runner can persist it. This is intentionally Lieying-local so the
 * Foundation runtime remains provider- and domain-neutral.
 */
export function assertLieyingPreparedArtifactBinding(
  result: LieyingVerifyCompanyIdentityResult,
  artifacts: readonly PreparedAgentArtifact[],
  context: PortableExecutionContext,
): void {
  if (result.status !== 'completed' && result.status !== 'needs_review') {
    if (artifacts.length !== 0) {
      throw new LieyingPortableFixtureError('LIEYING_ARTIFACT_BINDING_MISMATCH', 'terminal result cannot carry an artifact')
    }
    return
  }
  if (artifacts.length !== 1) {
    throw new LieyingPortableFixtureError('LIEYING_ARTIFACT_BINDING_MISMATCH', 'Lieying result must carry exactly one artifact')
  }
  const artifact = artifacts[0]!
  type VerifiedResultData = Extract<LieyingVerifyCompanyIdentityResult['data'], { verificationState: 'VERIFIED' }>
  type ReviewResultData = Extract<LieyingVerifyCompanyIdentityResult['data'], { verificationState: 'REVIEW_REQUIRED' }>
  const resultData = result.status === 'completed'
    ? result.data as VerifiedResultData
    : result.data as ReviewResultData
  const resultArtifact = result.status === 'completed'
    ? (result.data as VerifiedResultData).artifact
    : (result.data as ReviewResultData).reviewArtifact
  if (!isDeepStrictEqual(resultArtifact, artifact.canonicalJson)) {
    throw new LieyingPortableFixtureError('LIEYING_ARTIFACT_BINDING_MISMATCH', 'result artifact differs from canonical prepared artifact')
  }
  const contentPayload = { ...resultArtifact } as Record<string, unknown>
  for (const identityField of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) {
    delete contentPayload[identityField]
  }
  const recomputedContentFingerprint = computeAgentCanonicalFingerprint(contentPayload)
  const expectedEntityId = result.status === 'completed' ? resultData.resolvedCompanyId : resultData.candidateId
  if (resultArtifact.tenantId !== context.tenantId
    || resultArtifact.entityId !== expectedEntityId
    || resultArtifact.artifactId !== artifact.artifactId
    || resultArtifact.artifactType !== artifact.artifactType
    || resultArtifact.schemaVersion !== artifact.schemaVersion
    || resultArtifact.version !== artifact.version
    || resultArtifact.fingerprint !== artifact.fingerprint
    || resultArtifact.fingerprint !== recomputedContentFingerprint
    || resultArtifact.contentFingerprint !== recomputedContentFingerprint
    || resultArtifact.evidenceIds.length !== artifact.evidenceIds.length
    || resultArtifact.evidenceIds.some((id, index) => id !== artifact.evidenceIds[index])) {
    throw new LieyingPortableFixtureError('LIEYING_ARTIFACT_BINDING_MISMATCH', 'result artifact identity or evidence binding mismatch')
  }
  if (resultArtifact.candidateId !== resultData.candidateId
    || resultArtifact.candidateFingerprint !== resultData.candidateFingerprint
    || resultArtifact.discoveryRunId !== resultData.discoveryRunId
    || resultArtifact.evaluatedAt !== context.asOf
    || resultArtifact.scoringModelVersion !== 'qualification-v2.1/2.1.0'
    || resultArtifact.scoringModelFingerprint !== QUALIFICATION_V21_MODEL_FINGERPRINT) {
    throw new LieyingPortableFixtureError('LIEYING_ARTIFACT_BINDING_MISMATCH', 'result artifact model or lineage binding mismatch')
  }
}

function compareUtf16CodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareUtf16CodeUnits)
}

function identityWithoutRawEvidenceIds(identity: LieyingCandidateArtifactIdentity): Record<string, unknown> {
  const base: Record<string, unknown> = { ...identity }
  delete base.rawEvidenceIds
  return base
}

function assertIdentityMatch(expected: LieyingCandidateArtifactIdentity, actual: { identity: LieyingCandidateArtifactIdentity }): void {
  const expectedBase = identityWithoutRawEvidenceIds(expected)
  const actualBase = identityWithoutRawEvidenceIds(actual.identity)
  if (!isDeepStrictEqual(expectedBase, actualBase)) {
    throw new LieyingPortableFixtureError('LIEYING_CANDIDATE_ARTIFACT_MISMATCH', 'candidate artifact identity does not match declared input')
  }
}

function assertCandidateIdentity(identity: LieyingCandidateArtifactIdentity, candidate: CanonicalCandidateCompany, evidence: readonly RawDiscoveryEvidence[]): void {
  if (identity.tenantId !== candidate.tenantId || identity.entityId !== candidate.id) {
    throw new LieyingPortableFixtureError('LIEYING_SCOPE_MISMATCH', 'candidate artifact scope does not match candidate')
  }
  if (identity.fingerprint !== candidate.fingerprint) {
    throw new LieyingPortableFixtureError('LIEYING_CANDIDATE_FINGERPRINT_MISMATCH', 'candidate native fingerprint mismatch')
  }
  const expectedContentFingerprint = computeAgentCanonicalFingerprint({ candidate, evidence: [...evidence].sort((a, b) => compareUtf16CodeUnits(a.id, b.id)) })
  if (identity.contentFingerprint !== expectedContentFingerprint) {
    throw new LieyingPortableFixtureError('LIEYING_CONTENT_FINGERPRINT_MISMATCH', 'candidate content fingerprint mismatch')
  }
}

function mapReferenceKind(kind: RawDiscoveryEvidence['evidence']['referenceKind']): AgentEvidenceRef['referenceKind'] {
  if (kind === 'canonical') return 'canonical_external'
  if (kind === 'legacy_scoped') return 'legacy_scoped'
  throw new LieyingPortableFixtureError('LIEYING_REFERENCE_KIND_UNSUPPORTED', 'raw evidence reference kind cannot be mapped safely')
}

function projectRawEvidence(record: RawDiscoveryEvidence): AgentEvidenceRef {
  return agentEvidenceRefSchema.parse({
    id: record.id,
    tenantId: record.evidence.tenantId,
    referenceKind: mapReferenceKind(record.evidence.referenceKind),
    sourceType: record.evidence.sourceType,
    sourceId: record.evidence.sourceId,
    claim: record.evidence.claim,
    capturedAt: record.evidence.capturedAt,
    ...(record.evidence.observedAt ? { observedAt: record.evidence.observedAt } : {}),
    ...(record.evidence.expiresAt ? { expiresAt: record.evidence.expiresAt } : {}),
    confidence: record.evidence.confidence,
    ...(record.evidence.critical !== undefined ? { critical: record.evidence.critical } : {}),
  })
}

async function readCandidateFixture(
  context: PortableExecutionContext,
  identity: LieyingCandidateArtifactIdentity,
  ports: PortableReadPorts,
  declaredEvidenceRefs: readonly AgentEvidenceRef[],
): Promise<{ candidate: CanonicalCandidateCompany; evidence: RawDiscoveryEvidence[]; evidenceRefs: AgentEvidenceRef[]; explicitBusinessClosed?: ExplicitBusinessClosedBlocker }> {
  let resolved: Awaited<ReturnType<PortableReadPorts['readArtifact']>>
  try {
    resolved = await ports.readArtifact(identity)
  } catch {
    throw new LieyingPortableFixtureError('LIEYING_CANDIDATE_ARTIFACT_MISMATCH', 'candidate artifact is unavailable')
  }
  assertIdentityMatch(identity, resolved as unknown as { identity: LieyingCandidateArtifactIdentity })
  const fixture = candidateArtifactFixtureSchema.safeParse(resolved.canonicalJson)
  if (!fixture.success) {
    throw new LieyingPortableFixtureError('LIEYING_CANDIDATE_FIXTURE_INVALID', 'candidate fixture is malformed')
  }
  const { candidate, evidence, explicitBusinessClosed } = fixture.data
  if (candidate.tenantId !== context.tenantId || identity.tenantId !== context.tenantId) {
    throw new LieyingPortableFixtureError('LIEYING_SCOPE_MISMATCH', 'candidate tenant differs from run tenant')
  }
  assertCandidateIdentity(identity, candidate, evidence)
  const rawEvidenceIds = uniqueIdsOrThrow(evidence.map(({ id }) => id), 'fixture RawDiscoveryEvidence')
  const candidateEvidenceIds = uniqueIdsOrThrow(candidate.provenance.evidenceRefs.map(({ rawEvidenceId }) => rawEvidenceId), 'Candidate provenance')
  const identityEvidenceIds = sortedUniqueOrThrow(identity.rawEvidenceIds, 'Candidate artifact identity')
  const artifactEvidenceIds = sortedUniqueOrThrow(resolved.evidenceIds, 'stored candidate artifact')
  if (!sameIds(rawEvidenceIds, candidateEvidenceIds)
    || !sameIds(rawEvidenceIds, identityEvidenceIds)
    || !sameIds(rawEvidenceIds, artifactEvidenceIds)) {
    throw new LieyingPortableFixtureError('LIEYING_EVIDENCE_CLOSURE', 'candidate and raw evidence identities do not close')
  }
  if (explicitBusinessClosed) {
    const blockerEvidenceIds = uniqueSorted(explicitBusinessClosed.evidenceIds)
    if (blockerEvidenceIds.length !== explicitBusinessClosed.evidenceIds.length
      || (explicitBusinessClosed.state === 'OBSERVED' || explicitBusinessClosed.state === 'INFERRED') && blockerEvidenceIds.length === 0
      || blockerEvidenceIds.some((id) => !rawEvidenceIds.includes(id))) {
      throw new LieyingPortableFixtureError('LIEYING_EVIDENCE_CLOSURE', 'business closure assertion evidence does not close')
    }
  }
  const projected = evidence.map(projectRawEvidence).sort((a, b) => compareUtf16CodeUnits(a.id, b.id))
  const declaredById = new Map(declaredEvidenceRefs.map((ref) => [ref.id, ref]))
  const declaredEvidenceIds = uniqueIdsOrThrow(declaredEvidenceRefs.map(({ id }) => id), 'declared Agent evidence')
  if (!sameIds(rawEvidenceIds, declaredEvidenceIds) || declaredById.size !== declaredEvidenceRefs.length) {
    throw new LieyingPortableFixtureError('LIEYING_EVIDENCE_CLOSURE', 'declared and candidate evidence sets differ')
  }
  for (const ref of projected) {
    const declared = declaredById.get(ref.id)
    if (!declared || !isDeepStrictEqual(declared, ref) || declared.tenantId !== context.tenantId) {
      throw new LieyingPortableFixtureError('LIEYING_EVIDENCE_CONTENT_MISMATCH', 'declared evidence does not match candidate evidence')
    }
    let stored: AgentEvidenceRef
    try {
      stored = await ports.readEvidence(ref.id)
    } catch {
      throw new LieyingPortableFixtureError('LIEYING_EVIDENCE_CONTENT_MISMATCH', 'candidate evidence is unavailable')
    }
    if (!isDeepStrictEqual(stored, ref)) {
      throw new LieyingPortableFixtureError('LIEYING_EVIDENCE_CONTENT_MISMATCH', 'evidence port content differs from declared evidence')
    }
  }
  return {
    candidate,
    evidence: [...evidence].sort((a, b) => compareUtf16CodeUnits(a.id, b.id)),
    evidenceRefs: projected,
    ...(explicitBusinessClosed ? {
      explicitBusinessClosed: {
        state: explicitBusinessClosed.state,
        evidenceIds: [...explicitBusinessClosed.evidenceIds],
        ...(explicitBusinessClosed.explanation ? { explanation: explicitBusinessClosed.explanation } : {}),
      },
    } : {}),
  }
}

function uniqueIdsOrThrow(values: readonly string[], label: string): string[] {
  const sorted = uniqueSorted(values)
  if (sorted.length === 0 || sorted.length !== values.length) {
    throw new LieyingPortableFixtureError('LIEYING_EVIDENCE_CLOSURE', `${label} evidence IDs must be non-empty and unique`)
  }
  return sorted
}

function sortedUniqueOrThrow(values: readonly string[], label: string): string[] {
  const sorted = uniqueIdsOrThrow(values, label)
  if (values.some((value, index) => value !== sorted[index])) {
    throw new LieyingPortableFixtureError('LIEYING_EVIDENCE_CLOSURE', `${label} evidence IDs must be sorted`)
  }
  return sorted
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

function artifactPayload(evaluation: LieyingCompanyIdentityEvaluation, decision: LieyingCompanyIdentityDecision, evidenceIds: string[]) {
  const base = {
    candidateId: evaluation.candidateId,
    candidateFingerprint: evaluation.candidateFingerprint,
    discoveryRunId: evaluation.discoveryRunId,
    evaluatedAt: evaluation.evaluatedAt,
    scoringModelVersion: evaluation.scoringModelVersion,
    scoringModelFingerprint: evaluation.scoringModelFingerprint,
    evaluation: {
      identityStrength: evaluation.identityStrength,
      evidenceCoverage: evaluation.evidenceCoverage,
      evidenceConfidence: evaluation.evidenceConfidence,
      components: evaluation.components,
      conflicts: evaluation.conflicts,
      evidenceGaps: evaluation.evidenceGaps,
      supportingEvidenceIds: evaluation.supportingEvidenceIds,
      ignoredEvidenceIds: evaluation.ignoredEvidenceIds,
      unmappedFacts: evaluation.unmappedFacts,
      warnings: [...evaluation.warnings],
    },
    evidenceIds,
  }
  return decision.status === 'completed'
    ? { ...base, verificationState: 'VERIFIED' as const, resolvedCompanyId: evaluation.resolvedCompanyId! }
    : { ...base, verificationState: 'REVIEW_REQUIRED' as const, reviewReasons: decision.reviewReasons }
}

function fingerprintPayload(payload: Record<string, unknown>): string {
  return computeAgentCanonicalFingerprint(payload)
}

function buildArtifact(
  evaluation: LieyingCompanyIdentityEvaluation,
  decision: LieyingCompanyIdentityDecision,
  context: PortableExecutionContext,
  evaluatedAt: string,
  evidenceIds: string[],
): PreparedAgentArtifact {
  const content = { ...artifactPayload(evaluation, decision, evidenceIds), evaluatedAt }
  const fingerprint = fingerprintPayload(content)
  const completed = decision.status === 'completed'
  const artifactId = `${completed ? 'verified-company-identity' : 'company-identity-review'}:${fingerprint}`
  const canonicalJson = { ...content, artifactId, artifactType: completed ? 'verified_company_identity' : 'company_identity_review', schemaVersion: completed ? 'verified-company-identity/v1' : 'company-identity-review/v1', version: '1.0.0', fingerprint, contentFingerprint: fingerprint, tenantId: context.tenantId, entityId: completed ? evaluation.resolvedCompanyId! : evaluation.candidateId }
  return {
    artifactId,
    entityId: completed ? evaluation.resolvedCompanyId! : evaluation.candidateId,
    artifactType: completed ? 'verified_company_identity' : 'company_identity_review',
    schemaVersion: completed ? 'verified-company-identity/v1' : 'company-identity-review/v1',
    version: '1.0.0',
    fingerprint,
    canonicalJson,
    evidenceIds,
  }
}

function telemetry(): AgentSkillResult['telemetry'] {
  return { ...DETERMINISTIC_TELEMETRY }
}

function failedExecution(context: PortableExecutionContext, code: string, message: string): PreparedAgentExecution {
  return preparedAgentExecutionSchema.parse({
    tenantId: context.tenantId,
    result: {
      status: 'failed',
      skillId: LIEYING_VERIFY_COMPANY_IDENTITY_SKILL_ID,
      data: { reasonCode: code, summary: 'Lieying verification fixture was rejected safely.' },
      evidenceRefs: [],
      telemetry: telemetry(),
      nextHandoffs: [],
      error: { code, message: sanitizeAgentErrorMessage(message).slice(0, 2_000), retryable: false },
    },
    artifacts: [],
    domainMutations: [],
    evidenceProjections: [],
  })
}

function stoppedExecution(context: PortableExecutionContext, reasonCode: string): PreparedAgentExecution {
  return preparedAgentExecutionSchema.parse({
    tenantId: context.tenantId,
    result: {
      status: 'stopped',
      skillId: LIEYING_VERIFY_COMPANY_IDENTITY_SKILL_ID,
      data: { reasonCode, summary: 'No usable current identity evidence was available.' },
      evidenceRefs: [], telemetry: telemetry(), nextHandoffs: [],
    }, artifacts: [], domainMutations: [], evidenceProjections: [],
  })
}

async function prepareVerify(context: PortableExecutionContext, input: ReturnType<typeof lieyingVerifyCompanyIdentityInputSchema.parse>, ports: PortableReadPorts): Promise<PreparedAgentExecution> {
  try {
    const fixture = await readCandidateFixture(context, input.data.candidateArtifact, ports, input.evidenceRefs)
    const mapping = mapCandidateCompanyToQualificationV21Identity({ candidate: fixture.candidate, evidence: fixture.evidence, evaluatedAt: context.asOf })
    const evaluation = evaluateLieyingCompanyIdentity({ candidate: fixture.candidate, mapping, evidence: fixture.evidence.map(({ evidence }) => evidence), evaluatedAt: context.asOf, ...(fixture.explicitBusinessClosed ? { explicitBusinessClosed: fixture.explicitBusinessClosed } : {}) })
    const decision = routeLieyingCompanyIdentity(evaluation)
    if (decision.status === 'stopped') return stoppedExecution(context, 'insufficient_or_stale_evidence')
    const artifacts = [buildArtifact(evaluation, decision, context, context.asOf, fixture.evidenceRefs.map(({ id }) => id))]
    const artifact = artifacts[0]!
    const artifactData = JSON.parse(JSON.stringify(artifact.canonicalJson)) as Record<string, unknown>
    const evaluationData = {
      identityStrength: evaluation.identityStrength,
      evidenceCoverage: evaluation.evidenceCoverage,
      evidenceConfidence: evaluation.evidenceConfidence,
      components: evaluation.components,
      conflicts: evaluation.conflicts,
      evidenceGaps: evaluation.evidenceGaps,
      supportingEvidenceIds: evaluation.supportingEvidenceIds,
      ignoredEvidenceIds: evaluation.ignoredEvidenceIds,
      unmappedFacts: evaluation.unmappedFacts,
      warnings: evaluation.warnings,
    }
    const data = decision.status === 'completed'
      ? {
        candidateId: evaluation.candidateId,
        candidateFingerprint: evaluation.candidateFingerprint,
        discoveryRunId: evaluation.discoveryRunId,
        identityStrength: evaluation.identityStrength,
        evidenceCoverage: evaluation.evidenceCoverage,
        evidenceConfidence: evaluation.evidenceConfidence,
        evaluation: evaluationData,
        warnings: [...evaluation.warnings],
        verificationState: 'VERIFIED' as const,
        resolvedCompanyId: evaluation.resolvedCompanyId!,
        artifact: JSON.parse(JSON.stringify(artifactData)),
        reviewReasons: [],
      }
      : {
        candidateId: evaluation.candidateId,
        candidateFingerprint: evaluation.candidateFingerprint,
        discoveryRunId: evaluation.discoveryRunId,
        identityStrength: evaluation.identityStrength,
        evidenceCoverage: evaluation.evidenceCoverage,
        evidenceConfidence: evaluation.evidenceConfidence,
        evaluation: evaluationData,
        warnings: [...evaluation.warnings],
        verificationState: 'REVIEW_REQUIRED' as const,
        reviewArtifact: JSON.parse(JSON.stringify(artifactData)),
        reviewReasons: decision.reviewReasons,
      }
    const result = lieyingVerifyCompanyIdentityResultSchema.parse({
      status: decision.status,
      skillId: LIEYING_VERIFY_COMPANY_IDENTITY_SKILL_ID,
      data,
      evidenceRefs: fixture.evidenceRefs,
      telemetry: telemetry(),
      nextHandoffs: decision.status === 'completed' ? ['lieying/enrich-buyer-contacts'] : [],
    })
    assertLieyingPreparedArtifactBinding(result, artifacts, context)
    return preparedAgentExecutionSchema.parse(JSON.parse(JSON.stringify({
      tenantId: context.tenantId,
      result,
      artifacts,
      domainMutations: [],
      evidenceProjections: fixture.evidenceRefs,
    })))
  } catch (error) {
    if (error instanceof CandidateCompanyIdentityMappingError || error instanceof LieyingPortableFixtureError || error instanceof PortableCaseReadError || error instanceof ZodError) {
      return failedExecution(context, error instanceof LieyingPortableFixtureError ? error.code : 'LIEYING_FIXTURE_INVALID', error instanceof Error ? error.message : 'invalid Lieying fixture')
    }
    throw error
  }
}

const DISCOVERY_TELEMETRY = {
  durationMs: 0,
  toolCalls: 0,
  modelVersion: 'lieying-discover-buyers/1',
  promptVersion: 'none/1',
} as const

function discoveryTelemetry(): AgentSkillResult['telemetry'] {
  return { ...DISCOVERY_TELEMETRY }
}

function discoveryTerminalExecution(
  context: PortableExecutionContext,
  status: 'stopped' | 'failed',
  reasonCode: string,
  summary: string,
  message?: string,
): PreparedAgentExecution {
  return preparedAgentExecutionSchema.parse({
    tenantId: context.tenantId,
    result: {
      status,
      skillId: LIEYING_DISCOVER_BUYERS_SKILL_ID,
      data: { reasonCode, summary },
      evidenceRefs: [],
      telemetry: discoveryTelemetry(),
      nextHandoffs: [],
      ...(status === 'failed'
        ? { error: { code: reasonCode, message: sanitizeAgentErrorMessage(message ?? summary).slice(0, 2_000), retryable: false } }
        : {}),
    },
    artifacts: [],
    domainMutations: [],
    evidenceProjections: [],
  })
}

function buildDiscoveryArtifact(
  decision: LieyingDiscoveryProduced,
  context: PortableExecutionContext,
  evidenceIds: string[],
): PreparedAgentArtifact {
  const content = {
    discoveryRunId: decision.run.id,
    discoveryRunFingerprint: decision.run.fingerprint,
    discoveryRun: decision.run,
    // The candidates themselves, in full. The result envelope carries only their identities; this
    // is where a reader goes to see what each provider actually said.
    candidates: decision.discovered.map((entry) => ({
      candidate: entry.candidate,
      dedupKey: entry.dedupKey,
      dedupBasis: entry.dedupBasis,
      matchKeys: entry.matchKeys,
      familyId: entry.familyId,
      providerId: entry.providerId,
    })),
    excluded: decision.excluded.map((entry) => ({
      candidateId: entry.candidate.id,
      dedupKey: entry.dedupKey,
      reasonCode: entry.reasonCode,
      detail: entry.detail,
    })),
    duplicateGroups: decision.duplicateGroups,
    possibleDuplicateGroups: decision.possibleDuplicateGroups,
    manualReviewSignals: decision.manualReviewSignals,
    unmatchedExclusions: decision.unmatchedExclusions,
    providerUsage: decision.providerUsage,
    warnings: decision.warnings,
    reviewReasons: decision.reasons,
    discoveredAt: context.asOf,
    evidenceIds,
  }
  const fingerprint = computeAgentCanonicalFingerprint(content)
  const artifactId = `buyer-discovery-run:${fingerprint}`
  return {
    artifactId,
    entityId: decision.run.id,
    artifactType: 'buyer_discovery_run',
    schemaVersion: BUYER_DISCOVERY_RUN_SCHEMA_VERSION,
    version: '1.0.0',
    fingerprint,
    canonicalJson: {
      ...content,
      artifactId,
      artifactType: 'buyer_discovery_run',
      schemaVersion: BUYER_DISCOVERY_RUN_SCHEMA_VERSION,
      version: '1.0.0',
      fingerprint,
      contentFingerprint: fingerprint,
      tenantId: context.tenantId,
      entityId: decision.run.id,
    },
    evidenceIds,
  }
}

async function prepareDiscover(
  context: PortableExecutionContext,
  input: ReturnType<typeof lieyingDiscoverBuyersInputSchema.parse>,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  try {
    // The request names provider responses; the bodies are read here. A caller cannot reach past
    // this and hand the Skill a finished answer.
    const responses: LieyingDiscoveryProviderResponse[] = []
    for (const reference of input.data.providerResponses) {
      let payload: Record<string, unknown>
      try {
        payload = await ports.readProviderFixture(reference.fixtureId)
      } catch {
        throw new LieyingPortableFixtureError('LIEYING_PROVIDER_RESPONSE_UNAVAILABLE', 'a named provider response could not be read')
      }
      responses.push({
        familyId: reference.familyId,
        providerId: reference.providerId,
        payload,
        retrievedAt: reference.retrievedAt,
        sourceConfidence: reference.sourceConfidence,
        ...(reference.sourceUri ? { sourceUri: reference.sourceUri } : {}),
        ...(reference.license ? { license: reference.license } : {}),
      })
    }

    const decision: LieyingDiscoveryDecision = discoverBuyerCandidates({
      tenantId: context.tenantId,
      discoveredAt: context.asOf,
      startedAt: context.asOf,
      binding: input.data.binding,
      budget: input.data.budget,
      queryFamilies: input.data.queryFamilies.map((family) => ({
        familyId: family.familyId,
        providerId: family.providerId,
        terms: [...family.terms],
        geographyCodes: [...family.geographyCodes],
      })),
      exclusions: {
        excludedGeographyCodes: [...input.data.exclusions.excludedGeographyCodes],
        intermediaryNamePatterns: [...input.data.exclusions.intermediaryNamePatterns],
      },
      responses,
    })

    if (decision.status === 'STOPPED') {
      return discoveryTerminalExecution(context, 'stopped', decision.reasonCode.toLowerCase(), decision.detail)
    }

    // A run that survived every check but found nobody has nothing to hand to verification. Say so
    // rather than completing on an empty result.
    if (decision.discovered.length === 0 && decision.excluded.length === 0) {
      return discoveryTerminalExecution(context, 'stopped', 'no_provider_rows', 'No candidate company could be derived from any provider response.')
    }

    const evidenceRefs = decision.evidence.map(projectRawEvidence).sort((a, b) => compareUtf16CodeUnits(a.id, b.id))
    const evidenceIds = evidenceRefs.map(({ id }) => id)
    const artifact = buildDiscoveryArtifact(decision, context, evidenceIds)
    const artifactData = JSON.parse(JSON.stringify(artifact.canonicalJson)) as Record<string, unknown>

    const outcome = {
      discoveryRunId: decision.run.id,
      discoveryRunFingerprint: decision.run.fingerprint,
      candidates: decision.discovered.map((entry) => ({
        candidateId: entry.candidate.id,
        candidateFingerprint: entry.candidate.fingerprint,
        dedupKey: entry.dedupKey,
        dedupBasis: entry.dedupBasis,
        matchKeys: entry.matchKeys,
        ...(entry.strongKey ? { strongKey: entry.strongKey } : {}),
        ...(entry.weakKey ? { weakKey: entry.weakKey } : {}),
        familyId: entry.familyId,
        providerId: entry.providerId,
      })),
      excluded: decision.excluded.map((entry) => ({
        candidateId: entry.candidate.id,
        dedupKey: entry.dedupKey,
        reasonCode: entry.reasonCode,
        detail: entry.detail,
      })),
      duplicateGroups: decision.duplicateGroups,
      possibleDuplicateGroups: decision.possibleDuplicateGroups,
      manualReviewSignals: decision.manualReviewSignals,
      unmatchedExclusions: decision.unmatchedExclusions,
      providerUsage: decision.providerUsage,
      warnings: decision.warnings,
      artifact: artifactData,
    }

    const reviewRequired = decision.status === 'REVIEW_REQUIRED'
    const result = lieyingDiscoverBuyersResultSchema.parse({
      status: reviewRequired ? 'needs_review' : 'completed',
      skillId: LIEYING_DISCOVER_BUYERS_SKILL_ID,
      data: reviewRequired
        ? { ...outcome, discoveryState: 'REVIEW_REQUIRED', reviewReasons: decision.reasons }
        : { ...outcome, discoveryState: 'DISCOVERED', reviewReasons: [] },
      evidenceRefs,
      telemetry: discoveryTelemetry(),
      nextHandoffs: reviewRequired ? [] : ['lieying/verify-company-identity'],
    })

    return preparedAgentExecutionSchema.parse(JSON.parse(JSON.stringify({
      tenantId: context.tenantId,
      result,
      artifacts: [artifact],
      domainMutations: [],
      evidenceProjections: evidenceRefs,
    })))
  } catch (error) {
    if (error instanceof LieyingPortableFixtureError || error instanceof PortableCaseReadError || error instanceof ZodError) {
      return discoveryTerminalExecution(
        context,
        'failed',
        error instanceof LieyingPortableFixtureError ? error.code : 'LIEYING_DISCOVERY_INPUT_INVALID',
        'Lieying discovery input was rejected safely.',
        error instanceof Error ? error.message : 'invalid Lieying discovery input',
      )
    }
    throw error
  }
}

export function createLieyingPortableModule(): PortableAgentModule {
  return {
    agentId: 'lieying',
    moduleVersion: LIEYING_PORTABLE_MODULE_VERSION,
    skillIds: [LIEYING_VERIFY_COMPANY_IDENTITY_SKILL_ID, LIEYING_DISCOVER_BUYERS_SKILL_ID],
    async prepare(context, input, ports) {
      // The run envelope does not name the Skill, so the two request shapes distinguish themselves.
      // They are strict and disjoint: only discovery names provider responses.
      const data = (input as { data?: Record<string, unknown> }).data
      if (data && Object.hasOwn(data, 'providerResponses')) {
        return prepareDiscover(context, lieyingDiscoverBuyersInputSchema.parse(input), ports)
      }
      return prepareVerify(context, lieyingVerifyCompanyIdentityInputSchema.parse(input), ports)
    },
  }
}
