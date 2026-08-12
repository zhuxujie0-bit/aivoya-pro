import { randomUUID } from 'node:crypto'

import { getPostgres16Fixture } from '@aivoya/database/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { MemoryBankRouter } from './bank-router.js'
import { NoBusinessFacts } from './business-facts.js'
import type { MemoryAccessContext } from './contracts.js'
import { HindsightMemoryEngine } from './hindsight-engine.js'
import { DefaultMemoryGateway } from './memory-gateway.js'
import { PrismaMemoryRepository } from './repository.js'

const live = process.env.HINDSIGHT_LIVE_TEST === 'true'

describe.runIf(live)('live Hindsight MemoryGateway loop', () => {
  const admin = getPostgres16Fixture().createAdminClient()
  const engine = new HindsightMemoryEngine({
    baseUrl: process.env.HINDSIGHT_BASE_URL ?? 'http://127.0.0.1:8888',
    timeoutMs: 120_000,
  })
  let actorId: string
  let tenantId: string
  const agentId = `live-memory-agent-${randomUUID()}`

  beforeAll(async () => {
    await engine.probe()
    const actor = await admin.user.create({ data: {
      emailNormalized: `hindsight-live-${randomUUID()}@aivoya.local`,
      displayName: 'Hindsight Live Test',
    } })
    actorId = actor.id
    tenantId = (await admin.tenant.create({ data: {
      slug: `hindsight-live-${randomUUID()}`,
      name: 'Hindsight Live Test',
      createdById: actorId,
    } })).id
  })

  afterAll(async () => admin.$disconnect())

  it('persists a first-task correction and applies it in a new task', async () => {
    const content = 'A verified human correction requires future quotations to use tolerance ±0.02 mm.'
    const firstTask = gateway()
    const recorded = await firstTask.record_experience(context('11111111-1111-4111-8111-111111111111'), {
      scope: 'AGENT',
      reason: 'HUMAN_CORRECTION',
      content,
      importance: 95,
      occurredAt: new Date().toISOString(),
      taskId: 'live-task-one',
      outcome: 'SUCCESS',
    })

    const secondTask = gateway()
    const pack = await secondTask.build_context(context('22222222-2222-4222-8222-222222222222'), {
      taskId: 'live-task-two',
      goal: 'Prepare the next quotation using verified prior learning.',
      query: 'What tolerance must this quotation use?',
      maxTokens: 1_024,
    })
    const decision = pack.memories.some((memory) => memory.text.includes('0.02'))
      ? 'Quote tolerance as ±0.02 mm.'
      : 'Escalate because tolerance is unknown.'

    expect(await admin.agentMemoryRecord.findUnique({ where: { id: recorded.id } }))
      .toMatchObject({ state: 'ACTIVE', content })
    expect(pack.memories).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceRecordId: recorded.id, type: 'experience' }),
    ]))
    expect(decision).toBe('Quote tolerance as ±0.02 mm.')
  }, 180_000)

  function gateway(): DefaultMemoryGateway {
    return new DefaultMemoryGateway({
      repository: new PrismaMemoryRepository(),
      engine,
      router: new MemoryBankRouter(),
      businessFacts: new NoBusinessFacts(),
    })
  }

  function context(requestId: string): MemoryAccessContext {
    return { tenantId, agentId, actorKind: 'LONG_LIVED', actorId, requestId }
  }
})
