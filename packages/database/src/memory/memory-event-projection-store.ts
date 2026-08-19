import type { Prisma } from '../generated/prisma/client.js'

export type MemoryEventCandidateKey = Readonly<{
  tenantId: string
  sourceEventId: string
  agentId: string
  admissionRuleId: string
  candidateKey: string
}>

export type MemoryEventCandidatePolicy = Readonly<{
  profileVersion: string
  profileDigest: string
  tuningVersion: string
  importanceThreshold: number
  adapterId: string
  adapterVersion: string
  evidenceAuthorityId: string
}>

export type MemoryEventProjectionClaim =
  | Readonly<{ status: 'CLAIMED' }>
  | Readonly<{ status: 'BUSY' | 'IGNORED' }>
  | Readonly<{ status: 'COMPLETED'; memoryId: string }>

export class AgentMemoryEventProjectionStore {
  constructor(private readonly leaseMs = 30_000) {
    if (!Number.isInteger(leaseMs) || leaseMs < 1_000 || leaseMs > 300_000) {
      throw new RangeError('memory projection lease must be between 1 second and 5 minutes')
    }
  }

  async claim(tx: Prisma.TransactionClient, input: MemoryEventCandidateKey & MemoryEventCandidatePolicy & Readonly<{
    leaseOwner: string
    now: Date
  }>): Promise<MemoryEventProjectionClaim> {
    const key = candidateKey(input)
    const leaseUntil = new Date(input.now.getTime() + this.leaseMs)
    const inserted = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO agent_memory_event_projections (
        tenant_id, source_event_id, agent_id, admission_rule_id, candidate_key,
        profile_version, profile_digest, tuning_version, importance_threshold,
        adapter_id, adapter_version, evidence_authority_id,
        status, attempts, lease_owner, lease_until, created_at, updated_at
      ) VALUES (
        ${input.tenantId}::uuid, ${input.sourceEventId}::uuid, ${input.agentId},
        ${input.admissionRuleId}, ${input.candidateKey},
        ${input.profileVersion}, ${input.profileDigest}, ${input.tuningVersion},
        ${input.importanceThreshold}, ${input.adapterId}, ${input.adapterVersion},
        ${input.evidenceAuthorityId},
        'PROCESSING'::"AgentMemoryProjectionStatus", 1,
        ${input.leaseOwner}, ${leaseUntil}, ${input.now}, ${input.now}
      ) ON CONFLICT (
        tenant_id, source_event_id, agent_id, admission_rule_id, candidate_key
      ) DO NOTHING RETURNING id
    `
    if (inserted.length === 1) return { status: 'CLAIMED' }
    const existing = await tx.agentMemoryEventProjection.findUniqueOrThrow({ where: {
      tenantId_sourceEventId_agentId_admissionRuleId_candidateKey: key,
    } })
    const terminal = terminalClaim(existing)
    if (terminal) return terminal
    if (existing.status === 'PROCESSING' && existing.leaseUntil && existing.leaseUntil > input.now) {
      return { status: 'BUSY' }
    }
    const claimed = await tx.agentMemoryEventProjection.updateMany({
      where: {
        ...key,
        OR: [{ status: 'FAILED' }, { status: 'PROCESSING', leaseUntil: { lte: input.now } }],
      },
      data: {
        status: 'PROCESSING', attempts: { increment: 1 }, leaseOwner: input.leaseOwner,
        leaseUntil, failureCode: null,
        profileVersion: input.profileVersion, profileDigest: input.profileDigest,
        tuningVersion: input.tuningVersion, importanceThreshold: input.importanceThreshold,
        adapterId: input.adapterId, adapterVersion: input.adapterVersion,
        evidenceAuthorityId: input.evidenceAuthorityId,
      },
    })
    if (claimed.count === 1) return { status: 'CLAIMED' }
    const raced = await tx.agentMemoryEventProjection.findUniqueOrThrow({ where: {
      tenantId_sourceEventId_agentId_admissionRuleId_candidateKey: key,
    } })
    return terminalClaim(raced) ?? { status: 'BUSY' }
  }

  complete(tx: Prisma.TransactionClient, input: MemoryEventCandidateKey & Readonly<{
    memoryRecordId: string
  }>): Promise<void> {
    return this.transition(tx, input, {
      status: 'COMPLETED', memoryRecordId: input.memoryRecordId, completedAt: new Date(),
      leaseOwner: null, leaseUntil: null, failureCode: null,
    })
  }

  fail(tx: Prisma.TransactionClient, input: MemoryEventCandidateKey & Readonly<{
    failureCode: string
  }>): Promise<void> {
    return this.transition(tx, input, {
      status: 'FAILED', failureCode: input.failureCode, leaseOwner: null, leaseUntil: null,
    })
  }

  ignore(tx: Prisma.TransactionClient, input: MemoryEventCandidateKey & Readonly<{
    reason: string
  }>): Promise<void> {
    return this.transition(tx, input, {
      status: 'IGNORED', ignoredReason: input.reason, completedAt: new Date(),
      leaseOwner: null, leaseUntil: null,
    })
  }

  private async transition(
    tx: Prisma.TransactionClient,
    input: MemoryEventCandidateKey,
    data: Prisma.AgentMemoryEventProjectionUpdateManyMutationInput,
  ): Promise<void> {
    const updated = await tx.agentMemoryEventProjection.updateMany({
      where: { ...candidateKey(input), status: 'PROCESSING' }, data,
    })
    if (updated.count !== 1) throw new Error('MEMORY_EVENT_PROJECTION_STATE_CONFLICT')
  }
}

function candidateKey(input: MemoryEventCandidateKey) {
  return {
    tenantId: input.tenantId, sourceEventId: input.sourceEventId, agentId: input.agentId,
    admissionRuleId: input.admissionRuleId, candidateKey: input.candidateKey,
  }
}

function terminalClaim(input: {
  status: 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'IGNORED'
  memoryRecordId: string | null
}): MemoryEventProjectionClaim | undefined {
  if (input.status === 'COMPLETED' && input.memoryRecordId) {
    return { status: 'COMPLETED', memoryId: input.memoryRecordId }
  }
  if (input.status === 'IGNORED') return { status: 'IGNORED' }
  return undefined
}
