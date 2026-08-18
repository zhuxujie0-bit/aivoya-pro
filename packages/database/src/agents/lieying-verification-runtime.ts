import { isDeepStrictEqual } from 'node:util'

import {
  agentEvidenceRefSchema,
  canonicalCandidateCompanySchema,
  computeAgentCanonicalFingerprint,
  lieyingVerifyCompanyIdentityInputSchema,
  lieyingVerifyCompanyIdentityResultSchema,
  rawDiscoveryEvidenceSchema,
  type AgentEvidenceRef,
  type AgentSkillInput,
  type CanonicalCandidateCompany,
  type LieyingVerifyCompanyIdentityInput,
  type RawDiscoveryEvidence,
} from '@aivoya/contracts'
import {
  assertLieyingPreparedArtifactBinding,
  createLieyingPortableModule,
} from '@aivoya/buyer-qualification'
import type {
  PortableAgentModule,
  PortableArtifactIdentity,
  PortableReadPorts,
  PortableResolvedArtifact,
  PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'

import type { DatabaseClient } from '../client.js'
import type { Prisma } from '../generated/prisma/client.js'
import {
  DiscoveryStore,
} from '../discovery/discovery-store.js'
import {
  AgentRunStore,
  type AgentJobClaim,
  type AgentRunContextScope,
} from './agent-run-store.js'
import {
  PortableAgentExecutionStore,
  PortableAgentExecutionStoreError,
} from './portable-agent-execution-store-legacy.js'

type Tx = Prisma.TransactionClient

export const LIEYING_VERIFICATION_RUNTIME_ERROR_CODES = Object.freeze([
  'POSTGRES_LIEYING_RUN_MISMATCH',
  'POSTGRES_LIEYING_CLAIM_MISMATCH',
  'POSTGRES_LIEYING_INPUT_INVALID',
  'POSTGRES_LIEYING_SNAPSHOT_MISSING',
  'POSTGRES_LIEYING_SNAPSHOT_INVALID',
  'POSTGRES_LIEYING_BINDING_MISMATCH',
  'POSTGRES_LIEYING_EVIDENCE_LIMIT',
  'POSTGRES_LIEYING_PORT_UNSUPPORTED',
  'POSTGRES_LIEYING_PREPARED_INVALID',
] as const)

export type LieyingVerificationRuntimeErrorCode =
  (typeof LIEYING_VERIFICATION_RUNTIME_ERROR_CODES)[number]

export class LieyingVerificationRuntimeError extends Error {
  readonly code: LieyingVerificationRuntimeErrorCode

  constructor(code: LieyingVerificationRuntimeErrorCode, message: string) {
    super(message)
    this.name = 'LieyingVerificationRuntimeError'
    this.code = code
  }
}

function fail(code: LieyingVerificationRuntimeErrorCode, message: string): never {
  throw new LieyingVerificationRuntimeError(code, message)
}

function compareUtf16CodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sameOrderedStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

function mapReferenceKind(
  referenceKind: RawDiscoveryEvidence['evidence']['referenceKind'],
): AgentEvidenceRef['referenceKind'] {
  if (referenceKind === 'canonical') return 'canonical_external'
  if (referenceKind === 'legacy_scoped') return 'legacy_scoped'
  return fail('POSTGRES_LIEYING_SNAPSHOT_INVALID', 'Raw evidence reference kind is unsupported')
}

export function projectLieyingRawEvidence(record: RawDiscoveryEvidence): AgentEvidenceRef {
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
    ...(record.evidence.critical === undefined ? {} : { critical: record.evidence.critical }),
  })
}

/** Plaintext idempotency is deliberately absent from AgentRun safe snapshots. */
export const LIEYING_POSTGRES_WORKER_IDEMPOTENCY_KEY = 'lieying-postgres-worker/1'

export function reconstructLieyingVerificationInput(
  snapshot: unknown,
  identity: { readonly agentRunId: string, readonly skillRunId: string },
): LieyingVerifyCompanyIdentityInput {
  const source = (typeof snapshot === 'object' && snapshot !== null ? snapshot : {}) as {
    context?: unknown
    data?: unknown
    evidenceRefs?: unknown
  }
  const context = (typeof source.context === 'object' && source.context !== null
    ? source.context
    : {}) as Record<string, unknown>
  const parsed = lieyingVerifyCompanyIdentityInputSchema.safeParse({
    context: {
      ...context,
      agentRunId: identity.agentRunId,
      skillRunId: identity.skillRunId,
      idempotencyKey: LIEYING_POSTGRES_WORKER_IDEMPOTENCY_KEY,
    },
    data: source.data,
    evidenceRefs: source.evidenceRefs,
  })
  if (!parsed.success) {
    fail('POSTGRES_LIEYING_INPUT_INVALID', 'Persisted Lieying safe input cannot be reconstructed')
  }
  return parsed.data
}

export interface LieyingCandidateSnapshot {
  readonly candidate: CanonicalCandidateCompany
  readonly evidence: readonly RawDiscoveryEvidence[]
}

function referencedEvidenceIds(candidate: CanonicalCandidateCompany): string[] {
  const ids = new Set<string>()
  const add = (references: readonly { rawEvidenceId: string, tenantId?: string }[]) => {
    for (const reference of references) {
      if (reference.tenantId !== undefined && reference.tenantId !== candidate.tenantId) {
        fail('POSTGRES_LIEYING_SNAPSHOT_INVALID', 'Candidate contains a cross-tenant evidence reference')
      }
      ids.add(reference.rawEvidenceId)
    }
  }
  add(candidate.provenance.evidenceRefs)
  for (const identity of candidate.providerIdentities) {
    add(identity.evidenceRefs)
    add(identity.provenance.evidenceRefs)
    if (identity.derivation) add(identity.derivation.inputEvidenceRefs)
    if (identity.contradiction) add(identity.contradiction.evidenceRefs)
  }
  for (const fact of candidate.facts) {
    add(fact.evidenceRefs)
    if (fact.derivation) add(fact.derivation.inputEvidenceRefs)
    if (fact.contradiction) add(fact.contradiction.evidenceRefs)
  }
  for (const conflict of candidate.conflicts) add(conflict.evidenceRefs)
  return [...ids].sort(compareUtf16CodeUnits)
}

function assertCanonicalCandidate(candidate: CanonicalCandidateCompany): void {
  const { id, fingerprint, ...payload } = candidate
  const expected = computeAgentCanonicalFingerprint(payload)
  if (fingerprint !== expected || id !== `candidate-company:${expected}`) {
    fail('POSTGRES_LIEYING_SNAPSHOT_INVALID', 'Candidate native identity or fingerprint is invalid')
  }
}

function assertCanonicalRawEvidence(record: RawDiscoveryEvidence): void {
  if (record.evidence.id !== record.id || record.evidence.tenantId !== record.tenantId) {
    fail('POSTGRES_LIEYING_SNAPSHOT_INVALID', 'Raw evidence nested identity is invalid')
  }
  const payloadSha256 = computeAgentCanonicalFingerprint(record.payload)
  if (record.payloadSha256 !== payloadSha256) {
    fail('POSTGRES_LIEYING_SNAPSHOT_INVALID', 'Raw evidence payload fingerprint is invalid')
  }
  const descriptor = {
    tenantId: record.evidence.tenantId,
    referenceKind: record.evidence.referenceKind,
    sourceType: record.evidence.sourceType,
    sourceId: record.evidence.sourceId,
    claim: record.evidence.claim,
    capturedAt: record.evidence.capturedAt,
    ...(record.evidence.observedAt ? { observedAt: record.evidence.observedAt } : {}),
    ...(record.evidence.expiresAt ? { expiresAt: record.evidence.expiresAt } : {}),
    confidence: record.evidence.confidence,
    critical: record.evidence.critical ?? false,
  }
  const expectedIdentity = computeAgentCanonicalFingerprint({
    tenantId: record.tenantId,
    providerId: record.providerId,
    providerRecordId: record.providerRecordId,
    payloadSha256,
    retrievedAt: record.retrievedAt,
    ...(record.observedAt ? { observedAt: record.observedAt } : {}),
    ...(record.sourceUri ? { sourceUri: record.sourceUri } : {}),
    ...(record.license ? { license: record.license } : {}),
    evidence: descriptor,
  })
  if (record.id !== `raw-discovery:${expectedIdentity}`) {
    fail('POSTGRES_LIEYING_SNAPSHOT_INVALID', 'Raw evidence deterministic identity is invalid')
  }
}

class LieyingCandidateReadPorts implements PortableReadPorts {
  constructor(
    private readonly declaredIdentity: LieyingVerifyCompanyIdentityInput['data']['candidateArtifact'],
    private readonly artifact: PortableResolvedArtifact,
    private readonly evidenceById: ReadonlyMap<string, AgentEvidenceRef>,
  ) {}

  async readArtifact(identity: PortableArtifactIdentity): Promise<PortableResolvedArtifact> {
    if (!isDeepStrictEqual(identity, this.declaredIdentity)) {
      return fail('POSTGRES_LIEYING_BINDING_MISMATCH', 'Candidate artifact identity is unavailable')
    }
    return structuredClone(this.artifact)
  }

  async readEvidence(evidenceId: string): Promise<AgentEvidenceRef> {
    const evidence = this.evidenceById.get(evidenceId)
    if (!evidence) return fail('POSTGRES_LIEYING_BINDING_MISMATCH', 'Candidate evidence is unavailable')
    return structuredClone(evidence)
  }

  async readSource(): Promise<Uint8Array> {
    return fail('POSTGRES_LIEYING_PORT_UNSUPPORTED', 'Lieying verification cannot read source bytes')
  }

  async readProviderFixture(): Promise<Record<string, unknown>> {
    return fail('POSTGRES_LIEYING_PORT_UNSUPPORTED', 'Lieying verification cannot read provider fixtures')
  }
}

export function createLieyingCandidateReadPorts(input: {
  readonly tenantId: string
  readonly input: LieyingVerifyCompanyIdentityInput
  readonly snapshot: LieyingCandidateSnapshot
}): PortableReadPorts {
  if (input.snapshot.evidence.length > 100) {
    fail('POSTGRES_LIEYING_EVIDENCE_LIMIT', 'Candidate evidence closure exceeds the 100-item runtime limit')
  }
  let candidate: CanonicalCandidateCompany
  let evidence: RawDiscoveryEvidence[]
  try {
    candidate = canonicalCandidateCompanySchema.parse(input.snapshot.candidate)
    evidence = input.snapshot.evidence
      .map((record) => rawDiscoveryEvidenceSchema.parse(record))
      .sort((left, right) => compareUtf16CodeUnits(left.id, right.id))
  } catch {
    return fail('POSTGRES_LIEYING_SNAPSHOT_INVALID', 'Candidate snapshot violates the canonical contracts')
  }
  assertCanonicalCandidate(candidate)
  for (const record of evidence) assertCanonicalRawEvidence(record)

  const identity = input.input.data.candidateArtifact
  const evidenceIds = evidence.map(({ id }) => id)
  const transitiveIds = referencedEvidenceIds(candidate)
  if (candidate.tenantId !== input.tenantId
    || identity.tenantId !== input.tenantId
    || identity.entityId !== candidate.id
    || !sameOrderedStrings(evidenceIds, transitiveIds)) {
    fail('POSTGRES_LIEYING_BINDING_MISMATCH', 'Canonical Candidate snapshot scope or transitive evidence closure disagrees')
  }

  const projected = evidence.map(projectLieyingRawEvidence)
  const evidenceById = new Map(projected.map((reference) => [reference.id, reference]))
  const portableIdentity = { ...identity } as Record<string, unknown>
  delete portableIdentity.rawEvidenceIds
  return new LieyingCandidateReadPorts(structuredClone(identity), {
    identity: { ...portableIdentity, version: '1.0.0' } as PortableArtifactIdentity,
    canonicalJson: { candidate: structuredClone(candidate), evidence: structuredClone(evidence) },
    evidenceIds,
  }, evidenceById)
}

export function assertLieyingPreparedExecution(
  context: LieyingVerifyCompanyIdentityInput['context'],
  input: LieyingVerifyCompanyIdentityInput,
  prepared: PreparedAgentExecution,
  snapshot: LieyingCandidateSnapshot,
): void {
  if (prepared.tenantId !== context.tenantId || prepared.domainMutations.length !== 0) {
    fail('POSTGRES_LIEYING_PREPARED_INVALID', 'Lieying prepared execution must preserve scope and contain zero domain mutations')
  }
  const parsed = lieyingVerifyCompanyIdentityResultSchema.safeParse(prepared.result)
  if (!parsed.success) {
    fail('POSTGRES_LIEYING_PREPARED_INVALID', 'Lieying prepared result violates its strict contract')
  }
  try {
    assertLieyingPreparedArtifactBinding(parsed.data, prepared.artifacts, context)
  } catch {
    return fail('POSTGRES_LIEYING_PREPARED_INVALID', 'Lieying prepared result and artifact binding disagree')
  }

  const expectedRefs = [...input.evidenceRefs].sort((left, right) => compareUtf16CodeUnits(left.id, right.id))
  const expectedIds = expectedRefs.map(({ id }) => id)
  const emitsArtifact = parsed.data.status === 'completed' || parsed.data.status === 'needs_review'
  if (!emitsArtifact) {
    if (prepared.artifacts.length !== 0
      || prepared.evidenceProjections.length !== 0
      || parsed.data.evidenceRefs.length !== 0) {
      fail('POSTGRES_LIEYING_PREPARED_INVALID', 'Stopped or failed Lieying output must be side-effect free')
    }
    return
  }
  const artifact = prepared.artifacts[0]
  const data = parsed.data.data
  const canonicalContentFingerprint = computeAgentCanonicalFingerprint({
    candidate: snapshot.candidate,
    evidence: [...snapshot.evidence].sort((left, right) => compareUtf16CodeUnits(left.id, right.id)),
  })
  const canonicalCandidate = snapshot.candidate
  if (!('candidateId' in data)
    || !artifact
    || prepared.artifacts.length !== 1
    || !isDeepStrictEqual(prepared.evidenceProjections, expectedRefs)
    || !isDeepStrictEqual(parsed.data.evidenceRefs, expectedRefs)
    || !sameOrderedStrings(artifact.evidenceIds, expectedIds)
    || input.data.candidateArtifact.entityId !== canonicalCandidate.id
    || input.data.candidateArtifact.fingerprint !== canonicalCandidate.fingerprint
    || input.data.candidateArtifact.contentFingerprint !== canonicalContentFingerprint
    || data.candidateId !== canonicalCandidate.id
    || data.candidateFingerprint !== canonicalCandidate.fingerprint
    || data.discoveryRunId !== canonicalCandidate.discoveryRunId
    || (parsed.data.status === 'completed'
      && (!canonicalCandidate.resolvedCompanyId
        || data.resolvedCompanyId !== canonicalCandidate.resolvedCompanyId))) {
    fail('POSTGRES_LIEYING_PREPARED_INVALID', 'Lieying prepared graph differs from the exact Candidate and evidence input')
  }
}

export interface LieyingClaimedRunExecution {
  readonly claim: AgentJobClaim
  readonly agentRunId: string
  readonly skillRunId: string
  readonly startedAt: string
  readonly completedAt: string
}

export interface LieyingVerificationRunOutcome {
  readonly prepared: PreparedAgentExecution
  readonly storage: {
    readonly skillRunReplayed: boolean
    readonly primaryArtifactId: string
    readonly artifactRowIds: Readonly<Record<string, string>>
    readonly artifactsReplayed: boolean
  }
}

export interface LieyingVerificationRuntimeOptions {
  readonly prisma: DatabaseClient
  readonly module?: PortableAgentModule
  readonly runs?: AgentRunStore
  readonly discovery?: DiscoveryStore
}

export class LieyingVerificationRuntime {
  private readonly discovery: DiscoveryStore
  private readonly executions: PortableAgentExecutionStore
  private readonly candidateSnapshots = new WeakMap<object, LieyingCandidateSnapshot>()

  constructor(options: LieyingVerificationRuntimeOptions) {
    const module = options.module ?? createLieyingPortableModule()
    const runs = options.runs ?? new AgentRunStore()
    this.discovery = options.discovery ?? new DiscoveryStore()
    this.executions = new PortableAgentExecutionStore({
      prisma: options.prisma,
      runs,
      module,
      adapter: {
        reconstructInput: (snapshot, identity) => reconstructLieyingVerificationInput(snapshot, identity),
        resolveSkillId: (input) => this.resolveSkillId(input),
        buildReadPorts: (tx, context, input) => this.buildReadPorts(tx, context, input),
        validatePrepared: (context, input, prepared) => {
          const parsed = lieyingVerifyCompanyIdentityInputSchema.safeParse(input)
          if (!parsed.success) {
            return fail('POSTGRES_LIEYING_INPUT_INVALID', 'Lieying input was invalid after reconstruction')
          }
          const snapshot = this.candidateSnapshots.get(input as object)
          if (!snapshot) {
            return fail('POSTGRES_LIEYING_SNAPSHOT_MISSING', 'Canonical Candidate snapshot binding is unavailable')
          }
          assertLieyingPreparedExecution({ ...parsed.data.context, ...context }, parsed.data, prepared, snapshot)
        },
      },
    })
  }

  async executeClaimedRun(execution: LieyingClaimedRunExecution): Promise<LieyingVerificationRunOutcome> {
    try {
      return await this.executions.executeClaimedRun(execution)
    } catch (error) {
      if (!(error instanceof PortableAgentExecutionStoreError)) throw error
      if (error.code === 'PORTABLE_EXECUTION_RUN_MISMATCH') {
        return fail('POSTGRES_LIEYING_RUN_MISMATCH', error.message)
      }
      if (error.code === 'PORTABLE_EXECUTION_CLAIM_MISMATCH') {
        return fail('POSTGRES_LIEYING_CLAIM_MISMATCH', error.message)
      }
      return fail('POSTGRES_LIEYING_PREPARED_INVALID', error.message)
    }
  }

  private resolveSkillId(input: AgentSkillInput): 'lieying/verify-company-identity' {
    const parsed = lieyingVerifyCompanyIdentityInputSchema.safeParse(input)
    if (!parsed.success) {
      return fail('POSTGRES_LIEYING_INPUT_INVALID', 'Only lieying/verify-company-identity is supported')
    }
    return 'lieying/verify-company-identity'
  }

  private async buildReadPorts(
    tx: Tx,
    context: AgentRunContextScope,
    input: AgentSkillInput,
  ): Promise<PortableReadPorts> {
    const parsed = lieyingVerifyCompanyIdentityInputSchema.safeParse(input)
    if (!parsed.success) {
      return fail('POSTGRES_LIEYING_INPUT_INVALID', 'Lieying input violates the strict verification contract')
    }
    const snapshot = await this.discovery.getCandidateSnapshot(
      tx,
      parsed.data.data.candidateArtifact.entityId,
    )
    if (!snapshot) {
      return fail('POSTGRES_LIEYING_SNAPSHOT_MISSING', 'Canonical Candidate snapshot is unavailable')
    }
    this.candidateSnapshots.set(input as object, snapshot)
    return createLieyingCandidateReadPorts({
      tenantId: context.tenantId,
      input: parsed.data,
      snapshot,
    })
  }
}
