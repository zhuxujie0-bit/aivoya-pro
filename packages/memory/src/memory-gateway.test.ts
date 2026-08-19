import { describe, expect, it } from 'vitest'

import { MemoryBankRouter } from './bank-router.js'
import type {
  BusinessFact,
  MemoryAccessContext,
  RecordExperienceInput,
} from './contracts.js'
import type {
  EngineRecallItem,
  MemoryBank,
  MemoryEngine,
  TagGroup,
} from './engine.js'
import { DefaultMemoryGateway } from './memory-gateway.js'
import type {
  CreateRepositoryMemoryInput,
  MemoryRecord,
  MemoryRepository,
} from './repository.js'

describe('DefaultMemoryGateway', () => {
  it('carries a high-value experience from the first task into a new task context', async () => {
    const repository = new TestMemoryRepository()
    const engine = new TestMemoryEngine()
    const dependencies = {
      repository,
      engine,
      router: new MemoryBankRouter(),
      businessFacts: new StaticBusinessFacts([{ id: 'product-1', kind: 'PRODUCT', text: 'Product tolerance is evidence-backed.', evidenceRefs: ['evidence-7'], priority: 100 }]),
    }
    const firstTask = new DefaultMemoryGateway(dependencies)
    const recorded = await firstTask.record_experience(context('task-one'), experience({
      content: 'A verified customer correction requires quoting tolerance as ±0.02 mm.',
    }))

    const newTask = new DefaultMemoryGateway(dependencies)
    const pack = await newTask.build_context(context('task-two'), {
      taskId: 'task-two',
      goal: 'Prepare the next accurate quotation.',
      query: 'Which prior correction should be reused for the quotation?',
      entity: { type: 'product', id: 'product-1' },
      maxTokens: 512,
    })

    expect(recorded).toMatchObject({ state: 'ACTIVE', deduplicated: false })
    expect(repository.records.get(recorded.id)).toMatchObject({ state: 'ACTIVE' })
    expect(pack.businessFacts).toEqual([expect.objectContaining({ id: 'product-1', evidenceRefs: ['evidence-7'] })])
    expect(pack.memories).toEqual([expect.objectContaining({
      sourceRecordId: recorded.id,
      text: 'A verified customer correction requires quoting tolerance as ±0.02 mm.',
      type: 'experience',
    })])
    expect(pack.estimatedTokens).toBeLessThanOrEqual(512)
  })

  it('replays exact experience admission without retaining a duplicate', async () => {
    const repository = new TestMemoryRepository()
    const engine = new TestMemoryEngine()
    const gateway = gatewayWith(repository, engine)
    const input = experience({ content: 'A genuine outcome proved that a shorter outreach message received a reply.' })

    const first = await gateway.record_experience(context('task-one'), input)
    const replay = await gateway.record_experience(context('task-two'), input)

    expect(replay).toEqual({ id: first.id, state: 'ACTIVE', deduplicated: true })
    expect(engine.retained).toHaveLength(1)
  })

  it('marks failed persistence safely when Hindsight is unavailable', async () => {
    const repository = new TestMemoryRepository()
    const engine = new TestMemoryEngine()
    engine.failRetain = true
    const gateway = gatewayWith(repository, engine)

    await expect(gateway.record_experience(context('task-one'), experience({
      content: 'A critical failed attempt revealed a reusable provider timeout boundary.',
      reason: 'IMPORTANT_FAILURE',
    }))).rejects.toMatchObject({ code: 'MEMORY_ENGINE_FAILED' })
    expect([...repository.records.values()]).toEqual([expect.objectContaining({
      state: 'FAILED', failureCode: 'MEMORY_ENGINE_FAILED',
    })])
  })

  it('invalidates accessible memory and accepts feedback only for an accessible bank', async () => {
    const repository = new TestMemoryRepository()
    const engine = new TestMemoryEngine()
    const gateway = gatewayWith(repository, engine)
    const recorded = await gateway.record_experience(context('task-one'), experience({
      content: 'A high-value decision selected evidence-first wording for all future claims.',
      reason: 'HIGH_VALUE_DECISION',
    }))
    const record = repository.records.get(recorded.id)!

    const feedback = await gateway.feedback(context('task-two'), {
      bankId: record.bankId,
      externalMemoryId: record.externalMemoryIds[0]!,
      sourceRecordId: record.id,
      taskId: 'task-two',
      signal: 'HELPFUL',
      comment: 'This avoided an unsupported claim.',
    })
    await gateway.invalidate(context('task-two'), {
      memoryId: record.id,
      reason: 'A later verified outcome superseded this decision.',
    })

    expect(feedback.id).toMatch(/^feedback-/)
    expect(engine.invalidated).toEqual([{ bankId: record.bankId, ids: record.externalMemoryIds }])
    expect(repository.records.get(record.id)).toMatchObject({ state: 'INVALIDATED' })
    await expect(gateway.feedback(context('task-two'), {
      bankId: 'f'.repeat(64),
      externalMemoryId: 'foreign-unit',
      signal: 'HELPFUL',
    })).rejects.toMatchObject({ code: 'MEMORY_BANK_FORBIDDEN' })
  })

  it('keeps ContextPack bounded and prioritizes business facts over lower-ranked memory', async () => {
    const repository = new TestMemoryRepository()
    const engine = new TestMemoryEngine()
    const facts = Array.from({ length: 5 }, (_, index): BusinessFact => ({
      id: `fact-${index}`,
      kind: 'EVIDENCE',
      text: `Verified fact ${index} ${'x'.repeat(120)}`,
      evidenceRefs: [`evidence-${index}`],
      priority: 100 - index,
    }))
    const gateway = new DefaultMemoryGateway({
      repository, engine, router: new MemoryBankRouter(), businessFacts: new StaticBusinessFacts(facts),
    })
    await gateway.record_experience(context('task-one'), experience({
      content: `A lower-priority but reusable experience ${'y'.repeat(200)}`,
      importance: 20,
    }))

    const pack = await gateway.build_context(context('task-two'), {
      taskId: 'task-two', goal: 'Use verified evidence first.', maxTokens: 128,
    })

    expect(pack.estimatedTokens).toBeLessThanOrEqual(128)
    expect(pack.businessFacts.length).toBeGreaterThan(0)
    expect(pack.businessFacts[0]?.id).toBe('fact-0')
  })

  it('degrades build_context to business facts when Hindsight is unavailable', async () => {
    const repository = new TestMemoryRepository()
    const engine = new TestMemoryEngine()
    engine.failRecall = true
    const gateway = new DefaultMemoryGateway({
      repository,
      engine,
      router: new MemoryBankRouter(),
      businessFacts: new StaticBusinessFacts([{
        id: 'verified-fact', kind: 'EVIDENCE', text: 'Verified business truth remains available.',
        evidenceRefs: ['evidence-1'], priority: 100,
      }]),
    })

    await expect(gateway.build_context(context('task-two'), {
      taskId: 'task-two', goal: 'Continue safely from business facts.', maxTokens: 256,
    })).resolves.toMatchObject({
      businessFacts: [expect.objectContaining({ id: 'verified-fact' })],
      memories: [],
    })
  })

  it('admits only traceable recall and maps observations through their source facts', async () => {
    const repository = new TestMemoryRepository()
    const engine = new TestMemoryEngine()
    const gateway = gatewayWith(repository, engine)
    const recorded = await gateway.record_experience(context('task-one'), experience({
      content: 'A sourced experience supports the learned observation used by the next task.',
      sourceEventId: '55555555-5555-4555-8555-555555555555',
      evidenceRefs: ['knowledge-evidence:evidence-1'],
    }))
    const record = repository.records.get(recorded.id)!
    const sourceFactId = record.externalMemoryIds[0]!
    engine.items.set(record.bankId, [
      {
        id: 'observation-1', text: 'Reuse the sourced learned observation.', type: 'observation',
        sourceFactIds: [sourceFactId], score: 0.95,
      },
      {
        id: 'untraceable-ghost', text: 'This ghost must be dropped.', type: 'experience',
        sourceFactIds: [], score: 1,
      },
    ])

    await expect(gateway.recall(context('task-two'), {
      query: 'Which learned observation applies?', includeGlobal: false,
    })).resolves.toMatchObject({ items: [{
      id: 'observation-1',
      sourceRecordId: recorded.id,
      sourceEventId: '55555555-5555-4555-8555-555555555555',
      evidenceRefs: ['knowledge-evidence:evidence-1'],
      type: 'observation',
    }] })
  })
})

class TestMemoryRepository implements MemoryRepository {
  readonly records = new Map<string, MemoryRecord>()
  readonly feedbackRows: Array<{ id: string }> = []

  async createPending(_context: MemoryAccessContext, input: CreateRepositoryMemoryInput) {
    const duplicate = [...this.records.values()].find((record) =>
      record.tenantId === input.tenantId
      && record.bankId === input.bankId
      && record.scope === input.scope
      && record.scopeKey === input.scopeKey
      && record.contentHash === input.contentHash)
    if (duplicate) return { record: duplicate, deduplicated: true }
    const record: MemoryRecord = {
      ...input,
      state: 'PENDING',
      externalMemoryIds: [],
      failureCode: undefined,
      invalidationReason: undefined,
    }
    this.records.set(record.id, record)
    return { record, deduplicated: false }
  }

  async markActive(_context: MemoryAccessContext, id: string, externalMemoryIds: readonly string[]) {
    const record = this.require(id)
    const active: MemoryRecord = { ...record, state: 'ACTIVE', externalMemoryIds, failureCode: undefined }
    this.records.set(id, active)
    return active
  }

  async markFailed(_context: MemoryAccessContext, id: string, failureCode: string) {
    const failed: MemoryRecord = { ...this.require(id), state: 'FAILED', failureCode }
    this.records.set(id, failed)
    return failed
  }

  async getAccessible(_context: MemoryAccessContext, id: string) {
    return this.records.get(id) ?? null
  }

  async findSources(_context: MemoryAccessContext, bankId: string, externalMemoryIds: readonly string[]) {
    return [...this.records.values()].flatMap((record) => record.bankId === bankId
      ? record.externalMemoryIds.filter((id) => externalMemoryIds.includes(id))
        .map((externalMemoryId) => ({
          externalMemoryId,
          recordId: record.id,
          ...(typeof record.metadata.sourceEventId === 'string'
            ? { sourceEventId: record.metadata.sourceEventId }
            : {}),
          evidenceRefs: Array.isArray(record.metadata.evidenceRefs)
            ? record.metadata.evidenceRefs.filter((value): value is string => typeof value === 'string')
            : [],
        }))
      : [])
  }

  async invalidate(_context: MemoryAccessContext, id: string, reason: string) {
    const invalid: MemoryRecord = { ...this.require(id), state: 'INVALIDATED', invalidationReason: reason }
    this.records.set(id, invalid)
    return invalid
  }

  async appendFeedback() {
    const row = { id: `feedback-${this.feedbackRows.length + 1}` }
    this.feedbackRows.push(row)
    return row
  }

  async archiveExpired() { return 0 }
  async listConsolidationBanks() { return [] }

  private require(id: string): MemoryRecord {
    const record = this.records.get(id)
    if (!record) throw new Error('missing record')
    return record
  }
}

class TestMemoryEngine implements MemoryEngine {
  readonly retained: Array<{ bank: MemoryBank; documentId: string; content: string }> = []
  readonly items = new Map<string, EngineRecallItem[]>()
  readonly invalidated: Array<{ bankId: string; ids: readonly string[] }> = []
  failRetain = false
  failRecall = false

  async ensureBank() {}

  async retainExperience(input: {
    bank: MemoryBank; documentId: string; content: string; context: string; timestamp: string
  }) {
    if (this.failRetain) throw new Error('provider details must not escape')
    const id = `remote-${input.documentId}`
    this.retained.push({ bank: input.bank, documentId: input.documentId, content: input.content })
    const values = this.items.get(input.bank.bankId) ?? []
    values.push({ id, text: input.content, type: 'experience', sourceFactIds: [], score: 0.8 })
    this.items.set(input.bank.bankId, values)
    return { externalMemoryIds: [id] }
  }

  async recall(input: { bank: MemoryBank; query: string; maxTokens: number; tagGroups: readonly TagGroup[] }) {
    if (this.failRecall) throw new Error('provider details must not escape')
    return this.items.get(input.bank.bankId) ?? []
  }

  async invalidate(bank: MemoryBank, ids: readonly string[]) {
    this.invalidated.push({ bankId: bank.bankId, ids })
    const values = this.items.get(bank.bankId) ?? []
    this.items.set(bank.bankId, values.filter(({ id }) => !ids.includes(id)))
  }

  async consolidate() {}
}

class StaticBusinessFacts {
  constructor(private readonly facts: readonly BusinessFact[]) {}
  async load() { return this.facts }
}

function gatewayWith(repository: MemoryRepository, engine: MemoryEngine) {
  return new DefaultMemoryGateway({
    repository, engine, router: new MemoryBankRouter(), businessFacts: new StaticBusinessFacts([]),
  })
}

function context(taskId: string): MemoryAccessContext {
  return {
    tenantId: '11111111-1111-4111-8111-111111111111',
    agentId: 'sales-agent',
    actorKind: 'LONG_LIVED',
    actorId: '22222222-2222-4222-8222-222222222222',
    requestId: taskId === 'task-one'
      ? '33333333-3333-4333-8333-333333333333'
      : '44444444-4444-4444-8444-444444444444',
  }
}

function experience(overrides: Partial<RecordExperienceInput>): RecordExperienceInput {
  return {
    scope: 'AGENT',
    reason: 'HUMAN_CORRECTION',
    content: 'A verified human correction produced a reusable and durable experience.',
    importance: 80,
    occurredAt: '2026-08-11T08:00:00.000Z',
    ...overrides,
  }
}
