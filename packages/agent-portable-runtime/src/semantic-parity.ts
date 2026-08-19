import { isDeepStrictEqual } from 'node:util'

import type {
  AgentEvidenceRef,
  AgentSkillResult,
} from '@aivoya/contracts'

import type {
  PreparedAgentArtifact,
  PreparedAgentDomainMutation,
  PreparedAgentExecution,
} from './contracts.js'

/**
 * The fields retained by this normalizer are the portable business result.
 * Runtime measurements and persistence details are deliberately not part of it.
 */
export type NormalizedPreparedAgentExecutionForParity = ReturnType<
  typeof normalizePreparedAgentExecutionForParity
>

export class PortableParityError extends Error {
  constructor(message = 'portable prepared executions fail semantic parity') {
    super(message)
    this.name = 'PortableParityError'
  }
}

function sorted<T>(values: readonly T[], identity: (value: T) => string): T[] {
  return [...values].sort((left, right) => {
    const leftIdentity = identity(left)
    const rightIdentity = identity(right)
    return leftIdentity < rightIdentity ? -1 : leftIdentity > rightIdentity ? 1 : 0
  })
}

function normalizeEvidenceRef(ref: AgentEvidenceRef) {
  return {
    id: ref.id,
    tenantId: ref.tenantId,
    referenceKind: ref.referenceKind,
    sourceType: ref.sourceType,
    sourceId: ref.sourceId,
    claim: ref.claim,
    capturedAt: ref.capturedAt,
    ...(ref.observedAt ? { observedAt: ref.observedAt } : {}),
    ...(ref.expiresAt ? { expiresAt: ref.expiresAt } : {}),
    confidence: ref.confidence,
    ...(ref.critical !== undefined ? { critical: ref.critical } : {}),
  }
}

function normalizeResult(result: AgentSkillResult) {
  return {
    status: result.status,
    skillId: result.skillId,
    data: result.data,
    evidenceRefs: sorted(result.evidenceRefs, (ref) => ref.id).map(normalizeEvidenceRef),
    telemetry: {
      // durationMs and toolCalls are runtime observations, not business semantics.
      modelVersion: result.telemetry.modelVersion,
      promptVersion: result.telemetry.promptVersion,
    },
    nextHandoffs: [...result.nextHandoffs].sort(),
    ...(result.error ? { error: result.error } : {}),
  }
}

function normalizeArtifact(artifact: PreparedAgentArtifact) {
  return {
    artifactId: artifact.artifactId,
    entityId: artifact.entityId,
    artifactType: artifact.artifactType,
    schemaVersion: artifact.schemaVersion,
    version: artifact.version,
    fingerprint: artifact.fingerprint,
    canonicalJson: artifact.canonicalJson,
    evidenceIds: [...artifact.evidenceIds].sort(),
  }
}

function normalizeDomainMutation(mutation: PreparedAgentDomainMutation) {
  return {
    domainType: mutation.domainType,
    identity: mutation.identity,
    schemaVersion: mutation.schemaVersion,
    version: mutation.version,
    fingerprint: mutation.fingerprint,
    canonicalJson: mutation.canonicalJson,
    evidenceIds: [...mutation.evidenceIds].sort(),
  }
}

/**
 * Normalize a prepared result for comparison between file and database adapters.
 * No business field is dropped. The only intentionally excluded values are the
 * declared runtime counters and explicitly named adapter-wrapper properties used
 * by parity tests; arbitrary unknown business fields are never treated as noise.
 * PreparedAgentExecution has no separate lineage slot, so source/predecessor
 * lineage is compared when the module places it in result.data or canonicalJson.
 */
export function normalizePreparedAgentExecutionForParity(prepared: PreparedAgentExecution) {
  return {
    tenantId: prepared.tenantId,
    result: normalizeResult(prepared.result),
    artifacts: sorted(prepared.artifacts, (artifact) => artifact.artifactId).map(normalizeArtifact),
    domainMutations: sorted(
      prepared.domainMutations,
      (mutation) => `${mutation.domainType}\u0000${mutation.identity}\u0000${mutation.version}`,
    ).map(normalizeDomainMutation),
    evidenceProjections: sorted(prepared.evidenceProjections, (ref) => ref.id).map(normalizeEvidenceRef),
  }
}

/**
 * Assert that two adapter executions have identical portable business semantics.
 * Persistence IDs, paths, timestamps, and runtime counters must be kept outside
 * PreparedAgentExecution (or attached through an explicitly named adapter test
 * wrapper) and are ignored.
 */
export function expectPortableDatabaseParity(
  filePrepared: PreparedAgentExecution,
  databasePrepared: PreparedAgentExecution,
): void {
  const file = normalizePreparedAgentExecutionForParity(filePrepared)
  const database = normalizePreparedAgentExecutionForParity(databasePrepared)
  if (!isDeepStrictEqual(file, database)) {
    throw new PortableParityError()
  }
}
