import { describe, expect, it, vi } from 'vitest'

import type { MemoryAccessContext } from './contracts.js'
import { MemoryConsolidationCoordinator } from './memory-consolidation-coordinator.js'

describe('MemoryConsolidationCoordinator', () => {
  it('runs consolidation for every long-lived agent owner in every active tenant', async () => {
    const calls: MemoryAccessContext[] = []
    const coordinator = new MemoryConsolidationCoordinator({
      tenants: { listActiveTenantIds: async () => ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] },
      owners: { listAgentIds: async (tenantId) => tenantId.startsWith('1') ? ['sales-agent', 'support-agent'] : ['ops-agent'] },
      consolidator: { run: async (context) => {
        calls.push(context)
        return { archived: 0, consolidatedBanks: 0, failedBanks: [] }
      } },
      intervalMs: 10_000,
      onError: vi.fn(),
    })

    const summary = await coordinator.tick(new Date('2026-08-11T09:00:00.000Z'))

    expect(summary).toEqual({ tenants: 2, agents: 3, failedAgents: 0 })
    expect(calls.map(({ tenantId, agentId, actorKind, actorId }) => ({ tenantId, agentId, actorKind, actorId }))).toEqual([
      { tenantId: '11111111-1111-4111-8111-111111111111', agentId: 'sales-agent', actorKind: 'LONG_LIVED', actorId: '00000000-0000-4000-8000-000000000000' },
      { tenantId: '11111111-1111-4111-8111-111111111111', agentId: 'support-agent', actorKind: 'LONG_LIVED', actorId: '00000000-0000-4000-8000-000000000000' },
      { tenantId: '22222222-2222-4222-8222-222222222222', agentId: 'ops-agent', actorKind: 'LONG_LIVED', actorId: '00000000-0000-4000-8000-000000000000' },
    ])
  })

  it('continues after one agent fails and reports only safe context to the error sink', async () => {
    const onError = vi.fn()
    const coordinator = new MemoryConsolidationCoordinator({
      tenants: { listActiveTenantIds: async () => ['11111111-1111-4111-8111-111111111111'] },
      owners: { listAgentIds: async () => ['bad-agent', 'good-agent'] },
      consolidator: { run: async ({ agentId }) => {
        if (agentId === 'bad-agent') throw new Error('provider secret must not be logged')
        return { archived: 0, consolidatedBanks: 1, failedBanks: [] }
      } },
      intervalMs: 10_000,
      onError,
    })

    await expect(coordinator.tick()).resolves.toEqual({ tenants: 1, agents: 2, failedAgents: 1 })
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({
      code: 'MEMORY_CONSOLIDATION_AGENT_FAILED',
      tenantId: '11111111-1111-4111-8111-111111111111',
      agentId: 'bad-agent',
    }))
    expect(JSON.stringify(onError.mock.calls)).not.toContain('provider secret')
  })

  it('stops its background loop promptly when aborted', async () => {
    const controller = new AbortController()
    let ticks = 0
    const coordinator = new MemoryConsolidationCoordinator({
      tenants: { listActiveTenantIds: async () => { ticks += 1; return [] } },
      owners: { listAgentIds: async () => [] },
      consolidator: { run: async () => ({ archived: 0, consolidatedBanks: 0, failedBanks: [] }) },
      intervalMs: 10_000,
      onError: vi.fn(),
    })

    const running = coordinator.run(controller.signal)
    await vi.waitFor(() => expect(ticks).toBe(1))
    controller.abort()
    await expect(running).resolves.toBeUndefined()
  })
})
