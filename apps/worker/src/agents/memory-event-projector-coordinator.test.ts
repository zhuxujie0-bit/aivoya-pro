import { randomUUID } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { MemoryEventProjectorCoordinator } from './memory-event-projector-coordinator.js'
import { AgentMemoryRegistry } from './memory-profile-registry.js'
import { registrationWithReads } from './profile-scoped-memory-router.test.js'

describe('MemoryEventProjectorCoordinator', () => {
  it('iterates registered Adapters and isolates Event failures', async () => {
    const tenantId = randomUUID()
    const first = event(tenantId)
    const second = event(tenantId)
    const onError = vi.fn()
    const registration = registrationWithReads(['TASK', 'AGENT'])
    const registry = new AgentMemoryRegistry([registration], ['knowledge-evidence'])
    const projector = { project: vi.fn(async (_registration, _adapter, selected) => {
      if (selected.eventId === first.eventId) throw new Error('memory down')
    }) }
    const events = { listEvents: vi.fn(async (input) => {
      expect(input).toMatchObject({
        tenantId, agentId: 'analysis-agent', adapterId: 'knowledge-correction',
        eventName: 'knowledge.updated', aggregateType: 'knowledge_entry', limit: 25,
      })
      return [first, second]
    }) }
    const coordinator = new MemoryEventProjectorCoordinator({
      tenants: { listActiveTenantIds: vi.fn(async () => [tenantId]) }, registry, events, projector,
      batchSize: 25, intervalMs: 10_000, onError,
    })

    await expect(coordinator.tick()).resolves.toEqual({ tenants: 1, events: 2, failedEvents: 1 })
    expect(projector.project).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({
      code: 'MEMORY_EVENT_PROJECTION_FAILED', tenantId, sourceEventId: first.eventId,
      agentId: 'analysis-agent', profileVersion: expect.stringContaining('1.0.0+sha256.'),
      adapterId: 'knowledge-correction', adapterVersion: '1.0.0',
    }))
  })

  it('continues after tenant scan failure and stops cleanly on abort', async () => {
    const tenantId = randomUUID()
    const controller = new AbortController()
    const onError = vi.fn()
    const registry = new AgentMemoryRegistry([registrationWithReads(['TASK', 'AGENT'])], ['knowledge-evidence'])
    const coordinator = new MemoryEventProjectorCoordinator({
      tenants: { listActiveTenantIds: vi.fn(async () => [tenantId]) }, registry,
      events: { listEvents: vi.fn(async () => { controller.abort(); throw new Error('scan failed') }) },
      projector: { project: vi.fn() }, batchSize: 10, intervalMs: 10_000, onError,
    })

    await expect(coordinator.run(controller.signal)).resolves.toBeUndefined()
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({
      code: 'MEMORY_EVENT_TENANT_SCAN_FAILED', tenantId, agentId: 'analysis-agent',
    }))
  })
})

function event(tenantId: string) {
  return {
    tenantId, eventId: randomUUID(), actorId: randomUUID(), occurredAt: new Date(),
    name: 'knowledge.updated', aggregateType: 'knowledge_entry', aggregateId: randomUUID(), publicPayload: {},
  }
}
