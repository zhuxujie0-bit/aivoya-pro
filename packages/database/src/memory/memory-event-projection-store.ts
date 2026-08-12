import type { Prisma } from '../generated/prisma/client.js'

export type ClaimMemoryEventProjectionInput = Readonly<{
  tenantId: string
  sourceEventId: string
  agentId: string
  leaseOwner: string
  now: Date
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

  async claim(
    tx: Prisma.TransactionClient,
    input: ClaimMemoryEventProjectionInput,
  ): Promise<MemoryEventProjectionClaim> {
    const key = projectionKey(input)
    const leaseUntil = new Date(input.now.getTime() + this.leaseMs)
    const inserted = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO agent_memory_event_projections (
        tenant_id, source_event_id, agent_id, status, attempts,
        lease_owner, lease_until, created_at, updated_at
      ) VALUES (
        ${input.tenantId}::uuid, ${input.sourceEventId}::uuid, ${input.agentId},
        'PROCESSING'::"AgentMemoryProjectionStatus", 1,
        ${input.leaseOwner}, ${leaseUntil}, ${input.now}, ${input.now}
      )
      ON CONFLICT (tenant_id, source_event_id, agent_id) DO NOTHING
      RETURNING id
    `
    if (inserted.length === 1) return { status: 'CLAIMED' }

    const existing = await tx.agentMemoryEventProjection.findUniqueOrThrow({
      where: { tenantId_sourceEventId_agentId: key },
    })
    const terminal = terminalClaim(existing)
    if (terminal) return terminal
    if (existing.status === 'PROCESSING' && existing.leaseUntil && existing.leaseUntil > input.now) {
      return { status: 'BUSY' }
    }
    const claimed = await tx.agentMemoryEventProjection.updateMany({
      where: {
        ...key,
        OR: [
          { status: 'FAILED' },
          { status: 'PROCESSING', leaseUntil: { lte: input.now } },
        ],
      },
      data: {
        status: 'PROCESSING',
        attempts: { increment: 1 },
        leaseOwner: input.leaseOwner,
        leaseUntil,
        failureCode: null,
      },
    })
    if (claimed.count === 1) return { status: 'CLAIMED' }
    const raced = await tx.agentMemoryEventProjection.findUniqueOrThrow({
      where: { tenantId_sourceEventId_agentId: key },
    })
    return terminalClaim(raced) ?? { status: 'BUSY' }
  }

  async complete(tx: Prisma.TransactionClient, input: Readonly<{
    sourceEventId: string
    agentId: string
    memoryRecordId: string
  }>): Promise<void> {
    const completed = await tx.agentMemoryEventProjection.updateMany({
      where: { sourceEventId: input.sourceEventId, agentId: input.agentId, status: 'PROCESSING' },
      data: {
        status: 'COMPLETED',
        memoryRecordId: input.memoryRecordId,
        completedAt: new Date(),
        leaseOwner: null,
        leaseUntil: null,
        failureCode: null,
      },
    })
    if (completed.count !== 1) throw new Error('MEMORY_EVENT_PROJECTION_STATE_CONFLICT')
  }

  async fail(tx: Prisma.TransactionClient, input: Readonly<{
    sourceEventId: string
    agentId: string
    failureCode: string
  }>): Promise<void> {
    const failed = await tx.agentMemoryEventProjection.updateMany({
      where: { sourceEventId: input.sourceEventId, agentId: input.agentId, status: 'PROCESSING' },
      data: {
        status: 'FAILED',
        failureCode: input.failureCode,
        leaseOwner: null,
        leaseUntil: null,
      },
    })
    if (failed.count !== 1) throw new Error('MEMORY_EVENT_PROJECTION_STATE_CONFLICT')
  }

  async ignore(tx: Prisma.TransactionClient, input: Readonly<{
    sourceEventId: string
    agentId: string
    reason: string
  }>): Promise<void> {
    const ignored = await tx.agentMemoryEventProjection.updateMany({
      where: { sourceEventId: input.sourceEventId, agentId: input.agentId, status: 'PROCESSING' },
      data: {
        status: 'IGNORED',
        ignoredReason: input.reason,
        completedAt: new Date(),
        leaseOwner: null,
        leaseUntil: null,
      },
    })
    if (ignored.count !== 1) throw new Error('MEMORY_EVENT_PROJECTION_STATE_CONFLICT')
  }
}

function projectionKey(input: Pick<ClaimMemoryEventProjectionInput, 'tenantId' | 'sourceEventId' | 'agentId'>) {
  return { tenantId: input.tenantId, sourceEventId: input.sourceEventId, agentId: input.agentId }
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
