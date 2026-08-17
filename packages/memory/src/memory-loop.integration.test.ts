import { randomUUID } from 'node:crypto'

import { getPostgres16Fixture } from '@aivoya/database/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { MemoryBankRouter } from './bank-router.js'
import { NoBusinessFacts } from './business-facts.js'
import type { MemoryAccessContext } from './contracts.js'
import type { EngineRecallItem, MemoryBank, MemoryEngine } from './engine.js'
import { DefaultMemoryGateway } from './memory-gateway.js'
import { PrismaMemoryRepository } from './repository.js'

describe('Agent Memory System V1 persistence loop', () => {
  const admin = getPostgres16Fixture().createAdminClient()
  const engine = new PersistentTestEngine()
  let actorId: string
  let tenantId: string

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `memory-loop-${randomUUID()}@aivoya.local`,
      displayName: 'Memory Loop Agent',
    } })
    actorId = actor.id
    tenantId = (await admin.tenant.create({ data: {
      slug: `memory-loop-${randomUUID()}`,
      name: 'Memory Loop',
      createdById: actorId,
    } })).id
  })

  afterAll(async () => admin.$disconnect())

  it('records task one, persists it, recalls it in task two, and changes the agent decision', async () => {
    const content = 'A verified customer correction requires the agent to quote tolerance as ±0.02 mm.'
    const firstTaskGateway = createGateway(engine)
    const recorded = await firstTaskGateway.record_experience(context('task-one'), {
      scope: 'AGENT',
      reason: 'HUMAN_CORRECTION',
      content,
      importance: 95,
      occurredAt: '2026-08-11T08:00:00.000Z',
      taskId: 'task-one',
      outcome: 'SUCCESS',
    })

    await expect(admin.agentMemoryRecord.findUnique({ where: { id: recorded.id } }))
      .resolves.toMatchObject({ state: 'ACTIVE', content, ownerAgentId: 'sales-agent' })

    const secondTaskGateway = createGateway(engine)
    const contextPack = await secondTaskGateway.build_context(context('task-two'), {
      taskId: 'task-two',
      goal: 'Prepare a precise quotation using verified prior learning.',
      query: 'What tolerance should the quotation use?',
      maxTokens: 512,
    })
    const agentDecision = contextPack.memories.some((memory) => memory.text.includes('±0.02 mm'))
      ? 'Quote tolerance as ±0.02 mm.'
      : 'Escalate because tolerance is unknown.'

    expect(contextPack.memories).toEqual([expect.objectContaining({
      sourceRecordId: recorded.id,
      type: 'experience',
      text: content,
    })])
    expect(agentDecision).toBe('Quote tolerance as ±0.02 mm.')
  })

  function context(requestId: string): MemoryAccessContext {
    return {
      tenantId,
      agentId: 'sales-agent',
      actorKind: 'LONG_LIVED',
      actorId,
      requestId: requestId === 'task-one'
        ? '11111111-1111-4111-8111-111111111111'
        : '22222222-2222-4222-8222-222222222222',
    }
  }
})

function createGateway(engine: MemoryEngine): DefaultMemoryGateway {
  return new DefaultMemoryGateway({
    repository: new PrismaMemoryRepository(),
    engine,
    router: new MemoryBankRouter(),
    businessFacts: new NoBusinessFacts(),
  })
}

class PersistentTestEngine implements MemoryEngine {
  private readonly items = new Map<string, EngineRecallItem[]>()

  async ensureBank(): Promise<void> {}

  async retainExperience(input: Readonly<{
    bank: MemoryBank
    documentId: string
    content: string
  }>): Promise<{ externalMemoryIds: readonly string[] }> {
    const id = `remote-${input.documentId}`
    const values = this.items.get(input.bank.bankId) ?? []
    values.push({ id, text: input.content, type: 'experience', sourceFactIds: [], score: 0.95 })
    this.items.set(input.bank.bankId, values)
    return { externalMemoryIds: [id] }
  }

  async recall(input: Readonly<{ bank: MemoryBank }>): Promise<readonly EngineRecallItem[]> {
    return this.items.get(input.bank.bankId) ?? []
  }

  async invalidate(): Promise<void> {}
  async consolidate(): Promise<void> {}
}
