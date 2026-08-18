import type { Prisma } from '../generated/prisma/client.js'

export type AgentMemoryScope = 'TASK' | 'AGENT' | 'PROJECT' | 'TENANT' | 'GLOBAL'
export type AgentMemoryReason =
  | 'HUMAN_CORRECTION'
  | 'REAL_OUTCOME'
  | 'IMPORTANT_SUCCESS'
  | 'IMPORTANT_FAILURE'
  | 'ANOMALY'
  | 'HIGH_VALUE_DECISION'
export type AgentMemoryBankClass = 'PRIVATE' | 'PROJECT' | 'TENANT' | 'GLOBAL'
export type AgentMemoryFeedbackSignal = 'HELPFUL' | 'UNHELPFUL' | 'CORRECT' | 'INCORRECT'

export type CreatePendingMemoryInput = Readonly<{
  id: string
  tenantId: string
  ownerAgentId: string
  scope: AgentMemoryScope
  scopeKey: string
  reason: AgentMemoryReason
  content: string
  contentHash: string
  importance: number
  bankClass: AgentMemoryBankClass
  bankId: string
  externalDocumentId: string
  occurredAt: Date
  expiresAt: Date | null
  supersedesMemoryId: string | null
  metadata: Prisma.InputJsonValue
}>

export type AppendMemoryFeedbackInput = Readonly<{
  tenantId: string
  agentId: string
  bankId: string
  externalMemoryId: string
  memoryRecordId?: string
  taskId?: string
  signal: AgentMemoryFeedbackSignal
  comment?: string
}>

export type AgentMemoryStoreErrorCode =
  | 'MEMORY_NOT_FOUND'
  | 'MEMORY_STATE_CONFLICT'
  | 'MEMORY_REMOTE_UNIT_INVALID'

export class AgentMemoryStoreError extends Error {
  constructor(readonly code: AgentMemoryStoreErrorCode) {
    super(code)
    this.name = 'AgentMemoryStoreError'
  }
}

export class AgentMemoryStore {
  async createPending(tx: Prisma.TransactionClient, input: CreatePendingMemoryInput) {
    const key = {
      tenantId: input.tenantId,
      bankId: input.bankId,
      scope: input.scope,
      scopeKey: input.scopeKey,
      contentHash: input.contentHash,
    }
    const existing = await tx.agentMemoryRecord.findUnique({
      where: { tenantId_bankId_scope_scopeKey_contentHash: key },
    })
    if (existing) return { record: existing, deduplicated: true }

    try {
      const record = await tx.agentMemoryRecord.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          ownerAgentId: input.ownerAgentId,
          scope: input.scope,
          scopeKey: input.scopeKey,
          reason: input.reason,
          content: input.content,
          contentHash: input.contentHash,
          importance: input.importance,
          bankClass: input.bankClass,
          bankId: input.bankId,
          externalDocumentId: input.externalDocumentId,
          occurredAt: input.occurredAt,
          expiresAt: input.expiresAt,
          supersedesMemoryId: input.supersedesMemoryId,
          metadata: input.metadata,
        },
      })
      return { record, deduplicated: false }
    } catch (error: unknown) {
      if (!isUniqueViolation(error)) throw error
      const raced = await tx.agentMemoryRecord.findUnique({
        where: { tenantId_bankId_scope_scopeKey_contentHash: key },
      })
      if (!raced) throw error
      return { record: raced, deduplicated: true }
    }
  }

  async markActive(tx: Prisma.TransactionClient, id: string, externalMemoryIds: readonly string[]) {
    const ids = [...new Set(externalMemoryIds.map((value) => value.trim()).filter(Boolean))]
    if (ids.length === 0) throw new AgentMemoryStoreError('MEMORY_REMOTE_UNIT_INVALID')
    const result = await tx.agentMemoryRecord.updateMany({
      where: { id, state: 'PENDING' },
      data: { state: 'ACTIVE', externalMemoryIds: ids, failureCode: null },
    })
    if (result.count !== 1) throw new AgentMemoryStoreError('MEMORY_STATE_CONFLICT')
    return tx.agentMemoryRecord.findUniqueOrThrow({ where: { id } })
  }

  async markFailed(tx: Prisma.TransactionClient, id: string, failureCode: string) {
    const result = await tx.agentMemoryRecord.updateMany({
      where: { id, state: 'PENDING' },
      data: { state: 'FAILED', failureCode },
    })
    if (result.count !== 1) throw new AgentMemoryStoreError('MEMORY_STATE_CONFLICT')
    return tx.agentMemoryRecord.findUniqueOrThrow({ where: { id } })
  }

  getAccessible(tx: Prisma.TransactionClient, id: string) {
    return tx.agentMemoryRecord.findUnique({ where: { id } })
  }

  async findSources(
    tx: Prisma.TransactionClient,
    bankId: string,
    externalMemoryIds: readonly string[],
  ): Promise<
    Array<{
      externalMemoryId: string;
      recordId: string;
      metadata: Prisma.JsonValue;
    }>
  > {
    if (externalMemoryIds.length === 0) return []
    const requested = new Set(externalMemoryIds)
    const records = await tx.agentMemoryRecord.findMany({
      where: {
        bankId,
        state: 'ACTIVE',
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        externalMemoryIds: { hasSome: [...requested] },
      },
      select: { id: true, externalMemoryIds: true, metadata: true },
    })
    return records.flatMap((record) => record.externalMemoryIds
      .filter((externalMemoryId) => requested.has(externalMemoryId))
      .map((externalMemoryId) => ({
        externalMemoryId,
        recordId: record.id,
        metadata: record.metadata,
      })))
  }

  async invalidate(tx: Prisma.TransactionClient, id: string, reason: string) {
    const cleanedReason = reason.trim()
    if (!cleanedReason || cleanedReason.length > 500) {
      throw new AgentMemoryStoreError('MEMORY_STATE_CONFLICT')
    }
    const result = await tx.agentMemoryRecord.updateMany({
      where: { id, state: 'ACTIVE' },
      data: { state: 'INVALIDATED', invalidationReason: cleanedReason, invalidatedAt: new Date() },
    })
    if (result.count !== 1) throw new AgentMemoryStoreError('MEMORY_STATE_CONFLICT')
    return tx.agentMemoryRecord.findUniqueOrThrow({ where: { id } })
  }

  async archiveExpired(tx: Prisma.TransactionClient, now: Date): Promise<number> {
    const active = await tx.agentMemoryRecord.updateMany({
      where: { state: 'ACTIVE', expiresAt: { lte: now } },
      data: { state: 'ARCHIVED', invalidationReason: 'EXPIRED', archivedAt: now },
    })
    const invalidated = await tx.agentMemoryRecord.updateMany({
      where: { state: 'INVALIDATED', expiresAt: { lte: now } },
      data: { state: 'ARCHIVED', archivedAt: now },
    })
    return active.count + invalidated.count
  }

  async appendFeedback(tx: Prisma.TransactionClient, input: AppendMemoryFeedbackInput) {
    if (input.memoryRecordId) {
      const record = await tx.agentMemoryRecord.findUnique({ where: { id: input.memoryRecordId } })
      if (!record) throw new AgentMemoryStoreError('MEMORY_NOT_FOUND')
      if (record.bankId !== input.bankId || !record.externalMemoryIds.includes(input.externalMemoryId)) {
        throw new AgentMemoryStoreError('MEMORY_REMOTE_UNIT_INVALID')
      }
    }
    return tx.agentMemoryFeedback.create({
      data: {
        tenantId: input.tenantId,
        agentId: input.agentId,
        bankId: input.bankId,
        externalMemoryId: input.externalMemoryId,
        ...(input.memoryRecordId === undefined ? {} : { memoryRecordId: input.memoryRecordId }),
        ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
        signal: input.signal,
        ...(input.comment === undefined ? {} : { comment: input.comment }),
      },
    })
  }

  listConsolidationBanks(tx: Prisma.TransactionClient) {
    return tx.agentMemoryRecord.findMany({
      where: { state: 'ACTIVE' },
      distinct: ['bankId', 'scope', 'scopeKey'],
      orderBy: [{ bankId: 'asc' }, { scope: 'asc' }, { scopeKey: 'asc' }],
      select: { bankId: true, bankClass: true, scope: true, scopeKey: true },
    })
  }
}

function isUniqueViolation(error: unknown): error is { code: 'P2002' } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'
}
