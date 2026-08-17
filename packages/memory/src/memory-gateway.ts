import { createHash, randomUUID } from 'node:crypto'
import type { Prisma } from '@aivoya/database'

import { assertExperienceAdmitted } from './admission-policy.js'
import { MemoryBankRouter } from './bank-router.js'
import type { BusinessFactSource } from './business-facts.js'
import {
  recallInputSchema,
  type BuildContextInput,
  type BusinessFact,
  type ContextPack,
  type FeedbackInput,
  type InvalidateInput,
  type MemoryAccessContext,
  type MemoryGateway,
  type RecallInput,
  type RecallResult,
  type RecalledMemory,
  type RecordedExperience,
  type RecordExperienceInput,
} from './contracts.js'
import type { MemoryBank, MemoryEngine } from './engine.js'
import type { MemoryRepository } from './repository.js'

export type MemoryGatewayErrorCode =
  | 'MEMORY_ENGINE_FAILED'
  | 'MEMORY_NOT_FOUND'
  | 'MEMORY_STATE_CONFLICT'
  | 'MEMORY_BANK_FORBIDDEN'
  | 'MEMORY_FEEDBACK_INVALID'
  | 'CONTEXT_INPUT_INVALID'

export class MemoryGatewayError extends Error {
  constructor(readonly code: MemoryGatewayErrorCode) {
    super(code)
    this.name = 'MemoryGatewayError'
  }
}

export class DefaultMemoryGateway implements MemoryGateway {
  private readonly repository: MemoryRepository
  private readonly engine: MemoryEngine
  private readonly router: MemoryBankRouter
  private readonly businessFacts: BusinessFactSource

  constructor(input: Readonly<{
    repository: MemoryRepository
    engine: MemoryEngine
    router: MemoryBankRouter
    businessFacts: BusinessFactSource
  }>) {
    this.repository = input.repository
    this.engine = input.engine
    this.router = input.router
    this.businessFacts = input.businessFacts
  }

  async record_experience(
    context: MemoryAccessContext,
    input: RecordExperienceInput,
  ): Promise<RecordedExperience> {
    assertExperienceAdmitted(context, input)
    const bank = this.router.routeWrite(context, input)
    const created = await this.repository.createPending(context, {
      id: randomUUID(),
      tenantId: context.tenantId,
      ownerAgentId: context.agentId,
      scope: input.scope,
      scopeKey: bank.scopeKey,
      reason: input.reason,
      content: input.content.trim(),
      contentHash: createHash('sha256').update(input.content.trim()).digest('hex'),
      importance: input.importance,
      bankClass: bank.bankClass,
      bankId: bank.bankId,
      externalDocumentId: randomUUID(),
      occurredAt: new Date(input.occurredAt),
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      supersedesMemoryId: input.supersedesMemoryId ?? null,
      metadata: {
        ...(input.metadata ?? {}),
        ...(input.sourceEventId === undefined ? {} : { sourceEventId: input.sourceEventId }),
        ...(input.evidenceRefs === undefined ? {} : { evidenceRefs: input.evidenceRefs }),
      } as Prisma.InputJsonObject,
    })
    if (created.deduplicated && created.record.state === 'ACTIVE') {
      return { id: created.record.id, state: 'ACTIVE', deduplicated: true }
    }
    if (created.record.state !== 'PENDING') {
      throw new MemoryGatewayError('MEMORY_STATE_CONFLICT')
    }

    try {
      await this.engine.ensureBank(bank)
      const retained = await this.engine.retainExperience({
        bank,
        documentId: created.record.externalDocumentId,
        content: created.record.content,
        context: retainContext(input),
        timestamp: input.occurredAt,
      })
      await this.repository.markActive(context, created.record.id, retained.externalMemoryIds)
    } catch {
      try {
        await this.repository.markFailed(context, created.record.id, 'MEMORY_ENGINE_FAILED')
      } catch { /* preserve the safe engine failure */ }
      throw new MemoryGatewayError('MEMORY_ENGINE_FAILED')
    }

    if (input.supersedesMemoryId) {
      await this.invalidate(context, {
        memoryId: input.supersedesMemoryId,
        reason: `Superseded by memory ${created.record.id}`,
      })
    }
    return { id: created.record.id, state: 'ACTIVE', deduplicated: created.deduplicated }
  }

  async recall(context: MemoryAccessContext, input: RecallInput): Promise<RecallResult> {
    const parsed = recallInputSchema.parse(input)
    const banks = this.router.routeRecall(context, parsed)
    const perBankTokens = Math.max(128, Math.floor(parsed.maxTokens / Math.max(1, banks.length)))
    const recalled = await Promise.allSettled(banks.map(async (bank) => {
      await this.engine.ensureBank(bank)
      return {
        bank,
        items: await this.engine.recall({
          bank,
          query: [parsed.goal, parsed.query].filter(Boolean).join('\n'),
          maxTokens: perBankTokens,
          tagGroups: bank.tagGroups,
        }),
      }
    }))
    const successful = recalled.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
    if (successful.length === 0 && recalled.length > 0) {
      throw new MemoryGatewayError('MEMORY_ENGINE_FAILED')
    }

    const mapped = await Promise.all(successful.map(async ({ bank, items }) => {
      const sourceIds = items.flatMap((item) => [item.id, ...item.sourceFactIds])
      const sources = await this.repository.findSources(context, bank.bankId, sourceIds)
      const sourceByExternalId = new Map(sources.map((source) => [source.externalMemoryId, source]))
      return items.flatMap((item, index): RecalledMemory[] => {
        const source = sourceByExternalId.get(item.id)
          ?? item.sourceFactIds.map((id) => sourceByExternalId.get(id)).find(Boolean)
        if (!source) return []
        return [{
          id: item.id,
          bankId: bank.bankId,
          sourceRecordId: source.recordId,
          ...(source.sourceEventId === undefined ? {} : { sourceEventId: source.sourceEventId }),
          evidenceRefs: source.evidenceRefs,
          type: item.type,
          text: item.text,
          ...(item.context === undefined ? {} : { context: item.context }),
          ...(item.occurredAt === undefined ? {} : { occurredAt: item.occurredAt }),
          score: item.score + 1 / (index + 1) / 100,
        }]
      })
    }))
    const items = deduplicate(mapped.flat())
      .sort((left, right) => right.score - left.score)
      .slice(0, parsed.maxItems)
    return { items, estimatedTokens: estimateItems(items.map(({ text }) => text)) }
  }

  async build_context(context: MemoryAccessContext, input: BuildContextInput): Promise<ContextPack> {
    const goal = input.goal.trim()
    const maxTokens = input.maxTokens ?? 2_048
    if (!goal || goal.length > 4_000 || maxTokens < 128 || maxTokens > 8_192) {
      throw new MemoryGatewayError('CONTEXT_INPUT_INVALID')
    }
    const sourceInput = {
      goal,
      maxItems: 50,
      ...(input.entity === undefined ? {} : { entity: input.entity }),
      ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
      ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
    }
    const [facts, recalled] = await Promise.all([
      this.businessFacts.load(context, sourceInput),
      this.recall(context, {
        query: input.query?.trim() || goal,
        goal,
        maxItems: input.maxMemoryItems ?? 10,
        maxTokens: Math.max(128, Math.floor(maxTokens * 0.5)),
        includeGlobal: input.includeGlobal ?? true,
        ...(input.entity === undefined ? {} : { entity: input.entity }),
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
      }).catch((error: unknown): RecallResult => {
        if (error instanceof MemoryGatewayError && error.code === 'MEMORY_ENGINE_FAILED') {
          return { items: [], estimatedTokens: 0 }
        }
        throw error
      }),
    ])
    return compactContext(context, input, goal, maxTokens, facts, recalled.items)
  }

  async invalidate(context: MemoryAccessContext, input: InvalidateInput): Promise<void> {
    const record = await this.repository.getAccessible(context, input.memoryId)
    if (!record) throw new MemoryGatewayError('MEMORY_NOT_FOUND')
    if (record.state !== 'ACTIVE') throw new MemoryGatewayError('MEMORY_STATE_CONFLICT')
    const bank: MemoryBank = { bankId: record.bankId, bankClass: record.bankClass, tags: [] }
    try {
      await this.engine.invalidate(bank, record.externalMemoryIds, input.reason)
    } catch {
      throw new MemoryGatewayError('MEMORY_ENGINE_FAILED')
    }
    await this.repository.invalidate(context, record.id, input.reason)
  }

  async feedback(context: MemoryAccessContext, input: FeedbackInput): Promise<{ id: string }> {
    if (!this.router.isAccessibleBank(context, input.bankId, {
      ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
      ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
    })) {
      throw new MemoryGatewayError('MEMORY_BANK_FORBIDDEN')
    }
    if (input.sourceRecordId) {
      const record = await this.repository.getAccessible(context, input.sourceRecordId)
      if (!record || record.bankId !== input.bankId
        || !record.externalMemoryIds.includes(input.externalMemoryId)) {
        throw new MemoryGatewayError('MEMORY_FEEDBACK_INVALID')
      }
    }
    return this.repository.appendFeedback(context, {
      tenantId: context.tenantId,
      agentId: context.agentId,
      bankId: input.bankId,
      externalMemoryId: input.externalMemoryId,
      signal: input.signal,
      ...(input.sourceRecordId === undefined ? {} : { memoryRecordId: input.sourceRecordId }),
      ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
      ...(input.comment === undefined ? {} : { comment: input.comment }),
    })
  }
}

function retainContext(input: RecordExperienceInput): string {
  return JSON.stringify({
    kind: 'agent_experience',
    scope: input.scope,
    reason: input.reason,
    importance: input.importance,
    ...(input.outcome === undefined ? {} : { outcome: input.outcome }),
    ...(input.taskId === undefined ? {} : { task: input.taskId }),
    ...(input.projectId === undefined ? {} : { project: input.projectId }),
    ...(input.entity === undefined ? {} : { entity: input.entity }),
    ...(input.sourceSubagentId === undefined ? {} : { sourceSubagent: input.sourceSubagentId }),
    ...(input.sourceEventId === undefined ? {} : { sourceEventId: input.sourceEventId }),
    ...(input.evidenceRefs === undefined ? {} : { evidenceRefs: input.evidenceRefs }),
  })
}

function deduplicate(items: readonly RecalledMemory[]): RecalledMemory[] {
  const byText = new Map<string, RecalledMemory>()
  for (const item of items) {
    const key = item.text.trim().toLocaleLowerCase()
    const existing = byText.get(key)
    if (!existing || existing.score < item.score) byText.set(key, item)
  }
  return [...byText.values()]
}

function compactContext(
  context: MemoryAccessContext,
  input: BuildContextInput,
  goal: string,
  maxTokens: number,
  facts: readonly BusinessFact[],
  memories: readonly RecalledMemory[],
): ContextPack {
  let used = estimateItems([goal]) + 24
  const workingMemory: string[] = []
  for (const value of input.workingMemory ?? []) {
    const cleaned = value.trim()
    const cost = estimateItems([cleaned])
    if (cleaned && used + cost <= maxTokens) {
      workingMemory.push(cleaned)
      used += cost
    }
  }

  const selectedFacts: BusinessFact[] = []
  for (const fact of [...facts].sort((left, right) => right.priority - left.priority)) {
    const cost = estimateItems([fact.text, ...fact.evidenceRefs])
    if (used + cost <= maxTokens) {
      selectedFacts.push(fact)
      used += cost
    }
  }

  const selectedMemories: RecalledMemory[] = []
  for (const memory of [...memories].sort((left, right) => right.score - left.score)) {
    const cost = estimateItems([memory.text])
    if (used + cost <= maxTokens) {
      selectedMemories.push(memory)
      used += cost
    }
  }

  return {
    tenantId: context.tenantId,
    agentId: context.agentId,
    ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
    ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
    ...(input.entity === undefined ? {} : { entity: input.entity }),
    goal,
    workingMemory,
    businessFacts: selectedFacts,
    memories: selectedMemories,
    estimatedTokens: used,
    maxTokens,
  }
}

function estimateItems(values: readonly string[]): number {
  return values.reduce((total, value) => total + Math.ceil(value.length / 4) + 2, 0)
}
