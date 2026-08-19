import type { Prisma } from '../generated/prisma/client.js'

type Tx = Prisma.TransactionClient

export type ControlledArtifactReference = Readonly<{
  kind: 'controlled-artifact'
  id: string
  contentHash: string
  capturedAt: string
}>

export class ControlledArtifactResolver {
  async resolve(tx: Tx, scope: Readonly<{
    tenantId: string
    agentId: string
    ownerAgentRunId: string
    workflowExecutionId: string
    artifactId: string
  }>): Promise<ControlledArtifactReference> {
    const artifact = await tx.agentExecutionArtifact.findFirst({
      where: {
        id: scope.artifactId,
        tenantId: scope.tenantId,
        artifactKey: 'primary-result',
        artifactType: 'agent-skill-result',
        status: 'final',
        workflowExecutionId: scope.workflowExecutionId,
        workflowExecution: {
          agentId: scope.agentId,
          status: { in: ['completed', 'needs_review', 'stopped', 'failed'] },
          runAttempts: { some: { agentRunId: scope.ownerAgentRunId } },
        },
        primaryForSkillExecution: {
          is: {
            primaryArtifactId: scope.artifactId,
            status: { in: ['completed', 'needs_review', 'stopped', 'failed'] },
          },
        },
      },
      select: {
        id: true, contentFingerprint: true, createdAt: true, canonicalJson: true,
        evidence: { orderBy: { evidenceId: 'asc' }, select: {
          evidenceId: true, referenceKind: true, sourceType: true, sourceId: true, claim: true,
          capturedAt: true, observedAt: true, expiresAt: true, confidence: true, critical: true,
        } },
      },
    })
    if (!artifact) throw new Error('CONTROLLED_ARTIFACT_NOT_FOUND')
    if (!hasExactEvidenceClosure(artifact.canonicalJson, artifact.evidence)) {
      throw new Error('CONTROLLED_ARTIFACT_EVIDENCE_MISMATCH')
    }
    return Object.freeze({
      kind: 'controlled-artifact' as const,
      id: artifact.id,
      contentHash: artifact.contentFingerprint,
      capturedAt: artifact.createdAt.toISOString(),
    })
  }
}

function hasExactEvidenceClosure(
  canonicalJson: Prisma.JsonValue,
  rows: readonly Readonly<{
    evidenceId: string
    referenceKind: string
    sourceType: string
    sourceId: string
    claim: string
    capturedAt: Date
    observedAt: Date | null
    expiresAt: Date | null
    confidence: number
    critical: boolean
  }>[],
): boolean {
  if (!canonicalJson || typeof canonicalJson !== 'object' || Array.isArray(canonicalJson)) return false
  const refs = canonicalJson.evidenceRefs
  if (!Array.isArray(refs) || refs.length !== rows.length) return false
  const normalized = refs.map((value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    return {
      evidenceId: value.id,
      referenceKind: value.referenceKind,
      sourceType: value.sourceType,
      sourceId: value.sourceId,
      claim: value.claim,
      capturedAt: value.capturedAt,
      observedAt: value.observedAt ?? null,
      expiresAt: value.expiresAt ?? null,
      confidence: value.confidence,
      critical: value.critical ?? false,
    }
  }).sort((left, right) => String(left?.evidenceId).localeCompare(String(right?.evidenceId)))
  return normalized.every((ref, index) => {
    const row = rows[index]
    return ref !== null && row !== undefined
      && ref.evidenceId === row.evidenceId
      && ref.referenceKind === row.referenceKind
      && ref.sourceType === row.sourceType
      && ref.sourceId === row.sourceId
      && ref.claim === row.claim
      && ref.capturedAt === row.capturedAt.toISOString()
      && ref.observedAt === (row.observedAt?.toISOString() ?? null)
      && ref.expiresAt === (row.expiresAt?.toISOString() ?? null)
      && ref.confidence === row.confidence
      && ref.critical === row.critical
  })
}
