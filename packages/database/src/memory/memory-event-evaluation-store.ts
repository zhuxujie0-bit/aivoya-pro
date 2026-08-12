import type { Prisma } from '../generated/prisma/client.js'

export type MemoryEventEvaluationKey = Readonly<{
  tenantId: string
  sourceEventId: string
  agentId: string
  adapterId: string
  adapterVersion: string
}>

export type MemoryEventEvaluationClaim =
  | Readonly<{ status: 'CLAIMED' | 'BUSY' }>
  | Readonly<{ status: 'ENUMERATED'; candidateCount: number; candidateManifestHash: string }>

export class AgentMemoryEventEvaluationStore {
  constructor(private readonly leaseMs = 30_000) {
    if (!Number.isInteger(leaseMs) || leaseMs < 1_000 || leaseMs > 300_000) {
      throw new RangeError('memory evaluation lease must be between 1 second and 5 minutes')
    }
  }

  async claim(tx: Prisma.TransactionClient, input: MemoryEventEvaluationKey & Readonly<{
    leaseOwner: string
    now: Date
  }>): Promise<MemoryEventEvaluationClaim> {
    const leaseUntil = new Date(input.now.getTime() + this.leaseMs)
    const inserted = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO agent_memory_event_evaluations (
        tenant_id, source_event_id, agent_id, adapter_id, adapter_version,
        status, attempts, lease_owner, lease_until, created_at, updated_at
      ) VALUES (
        ${input.tenantId}::uuid, ${input.sourceEventId}::uuid, ${input.agentId},
        ${input.adapterId}, ${input.adapterVersion},
        'PROCESSING'::"AgentMemoryEvaluationStatus", 1,
        ${input.leaseOwner}, ${leaseUntil}, ${input.now}, ${input.now}
      ) ON CONFLICT (
        tenant_id, source_event_id, agent_id, adapter_id, adapter_version
      ) DO NOTHING RETURNING id
    `
    if (inserted.length === 1) return { status: 'CLAIMED' }
    const key = evaluationKey(input)
    const existing = await tx.agentMemoryEventEvaluation.findUniqueOrThrow({ where: {
      tenantId_sourceEventId_agentId_adapterId_adapterVersion: key,
    } })
    if (existing.status === 'ENUMERATED'
      && existing.candidateCount !== null && existing.candidateManifestHash !== null) {
      return {
        status: 'ENUMERATED', candidateCount: existing.candidateCount,
        candidateManifestHash: existing.candidateManifestHash,
      }
    }
    if (existing.status === 'PROCESSING' && existing.leaseUntil && existing.leaseUntil > input.now) {
      return { status: 'BUSY' }
    }
    const claimed = await tx.agentMemoryEventEvaluation.updateMany({
      where: {
        ...key,
        OR: [{ status: 'FAILED' }, { status: 'PROCESSING', leaseUntil: { lte: input.now } }],
      },
      data: {
        status: 'PROCESSING', attempts: { increment: 1 }, leaseOwner: input.leaseOwner,
        leaseUntil, failureCode: null,
      },
    })
    return claimed.count === 1 ? { status: 'CLAIMED' } : { status: 'BUSY' }
  }

  async enumerated(tx: Prisma.TransactionClient, input: MemoryEventEvaluationKey & Readonly<{
    candidateCount: number
    candidateManifestHash: string
  }>): Promise<void> {
    const updated = await tx.agentMemoryEventEvaluation.updateMany({
      where: { ...evaluationKey(input), status: 'PROCESSING' },
      data: {
        status: 'ENUMERATED', candidateCount: input.candidateCount,
        candidateManifestHash: input.candidateManifestHash, enumeratedAt: new Date(),
        leaseOwner: null, leaseUntil: null, failureCode: null,
      },
    })
    if (updated.count !== 1) throw new Error('MEMORY_EVENT_EVALUATION_STATE_CONFLICT')
  }

  async fail(tx: Prisma.TransactionClient, input: MemoryEventEvaluationKey & Readonly<{
    failureCode: string
  }>): Promise<void> {
    const updated = await tx.agentMemoryEventEvaluation.updateMany({
      where: { ...evaluationKey(input), status: 'PROCESSING' },
      data: { status: 'FAILED', failureCode: input.failureCode, leaseOwner: null, leaseUntil: null },
    })
    if (updated.count !== 1) throw new Error('MEMORY_EVENT_EVALUATION_STATE_CONFLICT')
  }
}

function evaluationKey(input: MemoryEventEvaluationKey) {
  return {
    tenantId: input.tenantId, sourceEventId: input.sourceEventId, agentId: input.agentId,
    adapterId: input.adapterId, adapterVersion: input.adapterVersion,
  }
}
