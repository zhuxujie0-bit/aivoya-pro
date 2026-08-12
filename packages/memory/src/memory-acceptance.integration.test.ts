import { randomUUID } from 'node:crypto'

import { getPostgres16Fixture } from '@aivoya/database/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { MemoryBankRouter } from './bank-router.js'
import { NoBusinessFacts } from './business-facts.js'
import type { MemoryAccessContext, RecordExperienceInput } from './contracts.js'
import type { EngineRecallItem, MemoryBank, MemoryEngine } from './engine.js'
import { DefaultMemoryGateway } from './memory-gateway.js'
import { PrismaMemoryRepository } from './repository.js'

describe('Memory System V1 merge acceptance', () => {
  const admin = getPostgres16Fixture().createAdminClient()
  const engine = new LeakyMemoryEngine()
  let actorId: string
  let firstTenantId: string
  let secondTenantId: string

  beforeAll(async () => {
    const actor = await admin.user.create({ data: {
      emailNormalized: `memory-acceptance-${randomUUID()}@aivoya.local`, displayName: 'Memory Acceptance',
    } })
    actorId = actor.id
    firstTenantId = (await admin.tenant.create({ data: {
      slug: `memory-acceptance-a-${randomUUID()}`, name: 'Memory Acceptance A', createdById: actorId,
    } })).id
    secondTenantId = (await admin.tenant.create({ data: {
      slug: `memory-acceptance-b-${randomUUID()}`, name: 'Memory Acceptance B', createdById: actorId,
    } })).id
  })

  afterAll(async () => admin.$disconnect())

  it('isolates private recall by tenant and agent', async () => {
    const tenantAAgentA = context(firstTenantId, 'agent-a')
    const tenantAAgentB = context(firstTenantId, 'agent-b')
    const tenantBAgentA = context(secondTenantId, 'agent-a')
    await gateway().record_experience(tenantAAgentA, experience('Tenant A agent A private correction.'))
    await gateway().record_experience(tenantAAgentB, experience('Tenant A agent B private correction.'))
    await gateway().record_experience(tenantBAgentA, experience('Tenant B agent A private correction.'))

    const [first, second, third] = await Promise.all([
      gateway().recall(tenantAAgentA, recallInput()),
      gateway().recall(tenantAAgentB, recallInput()),
      gateway().recall(tenantBAgentA, recallInput()),
    ])

    expect(first.items.map(({ text }) => text)).toEqual(['Tenant A agent A private correction.'])
    expect(second.items.map(({ text }) => text)).toEqual(['Tenant A agent B private correction.'])
    expect(third.items.map(({ text }) => text)).toEqual(['Tenant B agent A private correction.'])
  })

  it('filters invalidated and expired memories even if Hindsight returns stale units', async () => {
    const access = context(firstTenantId, `stale-agent-${randomUUID()}`)
    const invalidated = await gateway().record_experience(access, experience('This invalidated correction must never return.'))
    await gateway().invalidate(access, { memoryId: invalidated.id, reason: 'Superseded by verified truth.' })
    await gateway().record_experience(access, experience('This expired correction must never return.', {
      expiresAt: '2026-08-10T00:00:00.000Z',
    }))

    await expect(gateway().recall(access, recallInput())).resolves.toEqual({ items: [], estimatedTokens: 0 })
    await expect(gateway().build_context(access, {
      goal: 'Use only current learning.', maxTokens: 256,
    })).resolves.toMatchObject({ memories: [] })
  })

  it('deduplicates exact experience persistence and recall', async () => {
    const access = context(firstTenantId, `dedupe-agent-${randomUUID()}`)
    const input = experience('One exact durable experience must appear only once.')
    const first = await gateway().record_experience(access, input)
    const replay = await gateway().record_experience({ ...access, requestId: randomUUID() }, input)
    const recalled = await gateway().recall(access, recallInput())

    expect(replay).toEqual({ id: first.id, state: 'ACTIVE', deduplicated: true })
    expect(recalled.items).toHaveLength(1)
    expect(await admin.agentMemoryRecord.count({ where: { id: first.id } })).toBe(1)
  })

  it('returns only traceable recall provenance and caps unrelated history', async () => {
    const access = context(firstTenantId, `provenance-agent-${randomUUID()}`)
    const sourceEventId = randomUUID()
    const recorded = await gateway().record_experience(access, experience(
      'A sourced correction requires evidence-first tolerance wording.',
      { sourceEventId, evidenceRefs: ['knowledge-evidence:evidence-7'] },
    ))
    for (let index = 0; index < 20; index += 1) {
      await gateway().record_experience(access, experience(`Unrelated historical experience number ${index} must stay bounded.`))
    }

    const pack = await gateway().build_context(access, {
      goal: 'Prepare one evidence-backed tolerance quotation.',
      query: 'Which sourced correction applies?',
      maxTokens: 512,
      maxMemoryItems: 3,
    })

    expect(pack.memories.length).toBeLessThanOrEqual(3)
    expect(pack.estimatedTokens).toBeLessThanOrEqual(512)
    expect(pack.memories).toEqual(expect.arrayContaining([expect.objectContaining({
      sourceRecordId: recorded.id,
      sourceEventId,
      evidenceRefs: ['knowledge-evidence:evidence-7'],
    })]))
    expect(pack.memories.every(({ sourceRecordId }) => Boolean(sourceRecordId))).toBe(true)
  })

  function gateway(): DefaultMemoryGateway {
    return new DefaultMemoryGateway({
      repository: new PrismaMemoryRepository(), engine, router: new MemoryBankRouter(),
      businessFacts: new NoBusinessFacts(),
    })
  }

  function context(tenantId: string, agentId: string): MemoryAccessContext {
    return { tenantId, agentId, actorKind: 'LONG_LIVED', actorId, requestId: randomUUID() }
  }
})

class LeakyMemoryEngine implements MemoryEngine {
  private readonly items = new Map<string, EngineRecallItem[]>()
  async ensureBank(): Promise<void> {}
  async retainExperience(input: { bank: MemoryBank; documentId: string; content: string }) {
    const id = `remote-${input.documentId}`
    const current = this.items.get(input.bank.bankId) ?? []
    current.push({ id, text: input.content, type: 'experience', sourceFactIds: [], score: 0.95 })
    this.items.set(input.bank.bankId, current)
    return { externalMemoryIds: [id] }
  }
  async recall(input: { bank: MemoryBank }): Promise<readonly EngineRecallItem[]> {
    return this.items.get(input.bank.bankId) ?? []
  }
  async invalidate(): Promise<void> { /* intentionally leaks stale remote units */ }
  async consolidate(): Promise<void> {}
}

function experience(content: string, overrides: Partial<RecordExperienceInput> = {}): RecordExperienceInput {
  return {
    scope: 'AGENT', reason: 'HUMAN_CORRECTION', content, importance: 90,
    occurredAt: '2026-08-11T08:00:00.000Z', ...overrides,
  }
}

function recallInput() {
  return { query: 'Which prior correction applies?', maxItems: 50, maxTokens: 2_048, includeGlobal: false }
}
