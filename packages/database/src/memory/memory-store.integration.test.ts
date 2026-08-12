import { createHash, randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createDatabaseClient } from '../client.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { AgentMemoryOwnerCatalog } from './memory-owner-catalog.js'
import { AgentMemoryStore } from './memory-store.js'
import { withAgentMemoryTransaction } from './memory-transaction.js'

describe('AgentMemoryStore', () => {
  const admin = getPostgres16Fixture().createAdminClient()
  const worker = createDatabaseClient(getPostgres16Fixture().urls.worker)
  const store = new AgentMemoryStore()
  let actorId: string
  let firstTenantId: string
  let secondTenantId: string

  beforeAll(async () => {
    const actor = await admin.user.create({
      data: { emailNormalized: `memory-${randomUUID()}@aivoya.local`, displayName: 'Memory Actor' },
    })
    actorId = actor.id
    firstTenantId = (await admin.tenant.create({
      data: { slug: `memory-a-${randomUUID()}`, name: 'Memory A', createdById: actor.id },
    })).id
    secondTenantId = (await admin.tenant.create({
      data: { slug: `memory-b-${randomUUID()}`, name: 'Memory B', createdById: actor.id },
    })).id
  })

  afterAll(async () => Promise.all([admin.$disconnect(), worker.$disconnect()]))

  it('persists one scoped experience idempotently and advances its lifecycle', async () => {
    const context = memoryContext(firstTenantId, 'sales-agent')
    const input = pendingInput(firstTenantId, 'sales-agent', 'private-bank', 'AGENT', 'sales-agent')

    const first = await withAgentMemoryTransaction(context, (tx) => store.createPending(tx, input))
    const replay = await withAgentMemoryTransaction(memoryContext(firstTenantId, 'sales-agent'), (tx) =>
      store.createPending(tx, { ...input, id: randomUUID() }))

    expect(first.deduplicated).toBe(false)
    expect(replay).toMatchObject({ deduplicated: true, record: { id: first.record.id, state: 'PENDING' } })

    const active = await withAgentMemoryTransaction(memoryContext(firstTenantId, 'sales-agent'), (tx) =>
      store.markActive(tx, first.record.id, ['remote-unit-1', 'remote-unit-2']))
    expect(active).toMatchObject({ state: 'ACTIVE', externalMemoryIds: ['remote-unit-1', 'remote-unit-2'] })

    const failedTransition = withAgentMemoryTransaction(memoryContext(firstTenantId, 'sales-agent'), (tx) =>
      store.markFailed(tx, first.record.id, 'HINDSIGHT_UNAVAILABLE'))
    await expect(failedTransition).rejects.toMatchObject({ code: 'MEMORY_STATE_CONFLICT' })
  })

  it('enforces private-agent, shared-project, and tenant isolation in PostgreSQL RLS', async () => {
    const privateRecord = await withAgentMemoryTransaction(memoryContext(firstTenantId, 'agent-a'), (tx) =>
      store.createPending(tx, pendingInput(firstTenantId, 'agent-a', 'private-a', 'TASK', 'task-1')))
    const projectRecord = await withAgentMemoryTransaction(memoryContext(firstTenantId, 'agent-a'), (tx) =>
      store.createPending(tx, pendingInput(firstTenantId, 'agent-a', 'project-bank', 'PROJECT', 'project-1')))

    const sameAgent = await withAgentMemoryTransaction(memoryContext(firstTenantId, 'agent-a'), (tx) =>
      store.getAccessible(tx, privateRecord.record.id))
    const otherAgentPrivate = await withAgentMemoryTransaction(memoryContext(firstTenantId, 'agent-b'), (tx) =>
      store.getAccessible(tx, privateRecord.record.id))
    const otherAgentProject = await withAgentMemoryTransaction(memoryContext(firstTenantId, 'agent-b'), (tx) =>
      store.getAccessible(tx, projectRecord.record.id))
    const otherTenant = await withAgentMemoryTransaction(memoryContext(secondTenantId, 'agent-a'), (tx) =>
      store.getAccessible(tx, privateRecord.record.id))

    expect(sameAgent?.id).toBe(privateRecord.record.id)
    expect(otherAgentPrivate).toBeNull()
    expect(otherAgentProject?.id).toBe(projectRecord.record.id)
    expect(otherTenant).toBeNull()
  })

  it('maps recalled units, appends agent-private feedback, invalidates, and archives expiry', async () => {
    const context = memoryContext(firstTenantId, 'support-agent')
    const supportBankId = createHash('sha256').update('support-bank').digest('hex')
    const created = await withAgentMemoryTransaction(context, (tx) => store.createPending(tx, {
      ...pendingInput(firstTenantId, 'support-agent', supportBankId, 'AGENT', 'support-agent'),
      expiresAt: new Date('2026-08-13T00:00:00.000Z'),
    }))
    await withAgentMemoryTransaction(memoryContext(firstTenantId, 'support-agent'), (tx) =>
      store.markActive(tx, created.record.id, ['support-remote-1']))

    const sources = await withAgentMemoryTransaction(memoryContext(firstTenantId, 'support-agent'), (tx) =>
      store.findSources(tx, supportBankId, ['support-remote-1', 'missing']))
    expect(sources).toEqual([{
      externalMemoryId: 'support-remote-1', recordId: created.record.id, metadata: {},
    }])

    const feedback = await withAgentMemoryTransaction(memoryContext(firstTenantId, 'support-agent'), (tx) =>
      store.appendFeedback(tx, {
        tenantId: firstTenantId,
        agentId: 'support-agent',
        bankId: supportBankId,
        externalMemoryId: 'support-remote-1',
        memoryRecordId: created.record.id,
        taskId: 'new-task',
        signal: 'HELPFUL',
        comment: 'Prevented a repeated support mistake.',
      }))
    expect(feedback.signal).toBe('HELPFUL')

    const otherAgentFeedback = await withAgentMemoryTransaction(memoryContext(firstTenantId, 'agent-b'), (tx) =>
      tx.agentMemoryFeedback.findMany({ where: { id: feedback.id } }))
    expect(otherAgentFeedback).toEqual([])

    const invalidated = await withAgentMemoryTransaction(memoryContext(firstTenantId, 'support-agent'), (tx) =>
      store.invalidate(tx, created.record.id, 'Superseded by verified outcome'))
    expect(invalidated).toMatchObject({ state: 'INVALIDATED', invalidationReason: 'Superseded by verified outcome' })

    const archivedCount = await withAgentMemoryTransaction(memoryContext(firstTenantId, 'support-agent'), (tx) =>
      store.archiveExpired(tx, new Date('2026-08-14T00:00:00.000Z')))
    expect(archivedCount).toBe(1)
    await expect(withAgentMemoryTransaction(memoryContext(firstTenantId, 'support-agent'), (tx) =>
      store.getAccessible(tx, created.record.id))).resolves.toMatchObject({ state: 'ARCHIVED' })
  })

  it('lets only the Worker enumerate memory owners inside one tenant for background consolidation', async () => {
    const firstAgent = `catalog-a-${randomUUID()}`
    const secondAgent = `catalog-b-${randomUUID()}`
    await withAgentMemoryTransaction(memoryContext(firstTenantId, firstAgent), (tx) =>
      store.createPending(tx, pendingInput(firstTenantId, firstAgent, 'catalog-bank-a', 'AGENT', firstAgent)))
    await withAgentMemoryTransaction(memoryContext(firstTenantId, secondAgent), (tx) =>
      store.createPending(tx, pendingInput(firstTenantId, secondAgent, 'catalog-bank-b', 'AGENT', secondAgent)))

    const owners = await new AgentMemoryOwnerCatalog(worker).listAgentIds(firstTenantId)
    expect(owners).toEqual(expect.arrayContaining([firstAgent, secondAgent]))
    expect(await new AgentMemoryOwnerCatalog(worker).listAgentIds(secondTenantId)).toEqual([])
  })

  function memoryContext(tenantId: string, agentId: string) {
    return { tenantId, agentId, actorId, requestId: randomUUID() }
  }

  function pendingInput(
    tenantId: string,
    ownerAgentId: string,
    bankId: string,
    scope: 'TASK' | 'AGENT' | 'PROJECT' | 'TENANT',
    scopeKey: string,
  ) {
    const content = `${scope} experience for ${ownerAgentId} ${randomUUID()}`
    return {
      id: randomUUID(),
      tenantId,
      ownerAgentId,
      scope,
      scopeKey,
      reason: 'IMPORTANT_SUCCESS' as const,
      content,
      contentHash: createHash('sha256').update(content).digest('hex'),
      importance: 80,
      bankClass: scope === 'PROJECT' ? 'PROJECT' as const : 'PRIVATE' as const,
      bankId: /^[0-9a-f]{64}$/.test(bankId)
        ? bankId
        : createHash('sha256').update(bankId).digest('hex'),
      externalDocumentId: randomUUID(),
      occurredAt: new Date('2026-08-11T08:00:00.000Z'),
      expiresAt: null,
      supersedesMemoryId: null,
      metadata: {},
    }
  }
})
