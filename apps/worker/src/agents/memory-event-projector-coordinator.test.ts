import { randomUUID } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { MemoryEventProjectorCoordinator } from './memory-event-projector-coordinator.js'

describe('MemoryEventProjectorCoordinator', () => {
  it('enumerates a bounded batch and isolates tenant and Event failures', async () => {
    const tenantA = randomUUID()
    const tenantB = randomUUID()
    const events = {
      [tenantA]: [event(tenantA), event(tenantA)],
      [tenantB]: [event(tenantB)],
    }
    const onError = vi.fn()
    const projector = { project: vi.fn(async (input: ReturnType<typeof event>) => {
      if (input.eventId === events[tenantA]![0]!.eventId) throw new Error('hindsight down')
      return { status: 'COMPLETED' as const, memoryId: randomUUID() }
    }) }
    const coordinator = new MemoryEventProjectorCoordinator({
      tenants: { listActiveTenantIds: vi.fn(async () => [tenantA, tenantB]) },
      events: { listHumanCorrections: vi.fn(async (tenantId, limit) => {
        expect(limit).toBe(25)
        return events[tenantId as keyof typeof events] ?? []
      }) },
      projector,
      batchSize: 25,
      intervalMs: 10_000,
      onError,
    })

    await expect(coordinator.tick()).resolves.toEqual({ tenants: 2, events: 3, failedEvents: 1 })
    expect(projector.project).toHaveBeenCalledTimes(3)
    expect(onError).toHaveBeenCalledWith({
      code: 'MEMORY_EVENT_PROJECTION_FAILED',
      tenantId: tenantA,
      sourceEventId: events[tenantA]![0]!.eventId,
      agentId: 'xiwei',
    })
  })

  it('continues after tenant enumeration failure and stops cleanly on abort', async () => {
    const tenantA = randomUUID()
    const tenantB = randomUUID()
    const controller = new AbortController()
    const onError = vi.fn()
    const coordinator = new MemoryEventProjectorCoordinator({
      tenants: { listActiveTenantIds: vi.fn(async () => [tenantA, tenantB]) },
      events: { listHumanCorrections: vi.fn(async (tenantId) => {
        if (tenantId === tenantA) throw new Error('tenant query failed')
        controller.abort()
        return []
      }) },
      projector: { project: vi.fn() },
      batchSize: 10,
      intervalMs: 10_000,
      onError,
    })

    await expect(coordinator.run(controller.signal)).resolves.toBeUndefined()
    expect(onError).toHaveBeenCalledWith({
      code: 'MEMORY_EVENT_TENANT_SCAN_FAILED', tenantId: tenantA, agentId: 'xiwei',
    })
  })
})

function event(tenantId: string) {
  return {
    tenantId,
    eventId: randomUUID(),
    actorId: randomUUID(),
    occurredAt: new Date(),
  }
}
