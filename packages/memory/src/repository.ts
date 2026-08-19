import {
  AgentMemoryStore,
  withAgentMemoryTransaction,
  type AgentMemoryBankClass,
  type AgentMemoryFeedbackSignal,
  type AgentMemoryReason,
  type AgentMemoryScope,
  type Prisma,
} from '@aivoya/database'

import type { MemoryAccessContext } from './contracts.js'

export type MemoryRecordState = 'PENDING' | 'ACTIVE' | 'FAILED' | 'INVALIDATED' | 'ARCHIVED'

export type CreateRepositoryMemoryInput = Readonly<{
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

export type MemoryRecord = CreateRepositoryMemoryInput & Readonly<{
  state: MemoryRecordState
  externalMemoryIds: readonly string[]
  failureCode?: string | undefined
  invalidationReason?: string | undefined
}>

export type RepositoryFeedbackInput = Readonly<{
  tenantId: string
  agentId: string
  bankId: string
  externalMemoryId: string
  memoryRecordId?: string
  taskId?: string
  signal: AgentMemoryFeedbackSignal
  comment?: string
}>

export interface MemoryRepository {
  createPending(context: MemoryAccessContext, input: CreateRepositoryMemoryInput): Promise<{
    record: MemoryRecord
    deduplicated: boolean
  }>
  markActive(context: MemoryAccessContext, id: string, externalMemoryIds: readonly string[]): Promise<MemoryRecord>
  markFailed(context: MemoryAccessContext, id: string, failureCode: string): Promise<MemoryRecord>
  getAccessible(context: MemoryAccessContext, id: string): Promise<MemoryRecord | null>
  findSources(context: MemoryAccessContext, bankId: string, externalMemoryIds: readonly string[]): Promise<Array<{
    externalMemoryId: string
    recordId: string
    sourceEventId?: string
    evidenceRefs: readonly string[]
  }>>
  invalidate(context: MemoryAccessContext, id: string, reason: string): Promise<MemoryRecord>
  appendFeedback(context: MemoryAccessContext, input: RepositoryFeedbackInput): Promise<{ id: string }>
  archiveExpired(context: MemoryAccessContext, now: Date): Promise<number>
  listConsolidationBanks(context: MemoryAccessContext): Promise<Array<{
    bankId: string
    bankClass: AgentMemoryBankClass
    scope: AgentMemoryScope
    scopeKey: string
  }>>
}

export class PrismaMemoryRepository implements MemoryRepository {
  constructor(private readonly store = new AgentMemoryStore()) {}

  async createPending(context: MemoryAccessContext, input: CreateRepositoryMemoryInput) {
    const result = await withAgentMemoryTransaction(transactionContext(context), (tx) =>
      this.store.createPending(tx, {
        ...input,
        metadata: input.metadata,
      }))
    return { record: mapRecord(result.record), deduplicated: result.deduplicated }
  }

  async markActive(context: MemoryAccessContext, id: string, externalMemoryIds: readonly string[]) {
    return mapRecord(await withAgentMemoryTransaction(transactionContext(context), (tx) =>
      this.store.markActive(tx, id, externalMemoryIds)))
  }

  async markFailed(context: MemoryAccessContext, id: string, failureCode: string) {
    return mapRecord(await withAgentMemoryTransaction(transactionContext(context), (tx) =>
      this.store.markFailed(tx, id, failureCode)))
  }

  async getAccessible(context: MemoryAccessContext, id: string) {
    const record = await withAgentMemoryTransaction(transactionContext(context), (tx) =>
      this.store.getAccessible(tx, id))
    return record ? mapRecord(record) : null
  }

  findSources(context: MemoryAccessContext, bankId: string, externalMemoryIds: readonly string[]) {
    return withAgentMemoryTransaction(transactionContext(context), async (tx) => {
      const sources = await this.store.findSources(tx, bankId, externalMemoryIds)
      return sources.map((source) => ({
        externalMemoryId: source.externalMemoryId,
        recordId: source.recordId,
        ...provenance(source.metadata),
      }))
    })
  }

  async invalidate(context: MemoryAccessContext, id: string, reason: string) {
    return mapRecord(await withAgentMemoryTransaction(transactionContext(context), (tx) =>
      this.store.invalidate(tx, id, reason)))
  }

  async appendFeedback(context: MemoryAccessContext, input: RepositoryFeedbackInput): Promise<{ id: string }> {
    return withAgentMemoryTransaction(transactionContext(context), (tx) =>
      this.store.appendFeedback(tx, input))
  }

  archiveExpired(context: MemoryAccessContext, now: Date) {
    return withAgentMemoryTransaction(transactionContext(context), (tx) =>
      this.store.archiveExpired(tx, now))
  }

  async listConsolidationBanks(context: MemoryAccessContext): Promise<Array<{
    bankId: string
    bankClass: AgentMemoryBankClass
    scope: AgentMemoryScope
    scopeKey: string
  }>> {
    return withAgentMemoryTransaction(transactionContext(context), (tx) =>
      this.store.listConsolidationBanks(tx))
  }
}

function transactionContext(context: MemoryAccessContext) {
  return {
    tenantId: context.tenantId,
    agentId: context.agentId,
    actorId: context.actorId,
    requestId: context.requestId,
  }
}

function mapRecord(record: {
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
  metadata: unknown
  state: MemoryRecordState
  externalMemoryIds: readonly string[]
  failureCode: string | null
  invalidationReason: string | null
}): MemoryRecord {
  return {
    id: record.id,
    tenantId: record.tenantId,
    ownerAgentId: record.ownerAgentId,
    scope: record.scope,
    scopeKey: record.scopeKey,
    reason: record.reason,
    content: record.content,
    contentHash: record.contentHash,
    importance: record.importance,
    bankClass: record.bankClass,
    bankId: record.bankId.trim(),
    externalDocumentId: record.externalDocumentId,
    occurredAt: record.occurredAt,
    expiresAt: record.expiresAt,
    supersedesMemoryId: record.supersedesMemoryId,
    metadata: isRecord(record.metadata) ? record.metadata as Prisma.InputJsonObject : {},
    state: record.state,
    externalMemoryIds: record.externalMemoryIds,
    ...(record.failureCode === null ? {} : { failureCode: record.failureCode }),
    ...(record.invalidationReason === null ? {} : { invalidationReason: record.invalidationReason }),
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function provenance(metadata: unknown): { sourceEventId?: string; evidenceRefs: readonly string[] } {
  if (!isRecord(metadata)) return { evidenceRefs: [] }
  const sourceEventId = typeof metadata.sourceEventId === 'string' ? metadata.sourceEventId : undefined
  const evidenceRefs = Array.isArray(metadata.evidenceRefs)
    ? metadata.evidenceRefs.filter((value): value is string => typeof value === 'string')
    : []
  return {
    ...(sourceEventId === undefined ? {} : { sourceEventId }),
    evidenceRefs,
  }
}
