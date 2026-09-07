import { describe, expect, it, vi } from 'vitest'

import { AgentRunReadsService } from './agent-run-reads.service.js'

const auth = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  actorId: '22222222-2222-4222-8222-222222222222',
} as never

describe('AgentRunReadsService', () => {
  it('uses only the authenticated tenant when reading summary and recent runs', async () => {
    const summary = {
      statusCounts: {
        RUNNING: 0, SUCCEEDED: 0, FAILED: 0, CANCELLED: 0, BLOCKED: 0, ABORTED: 0,
      },
      completedLast24Hours: 0,
      lastUpdatedAt: null,
      today: { executionCount: 0, successRate: null, averageDurationMs: null },
      byKind: [],
    }
    const store = {
      summary: vi.fn(async () => summary),
      recent: vi.fn(async () => []),
    }
    const contexts: unknown[] = []
    const runTransaction = async (context: unknown, callback: (tx: unknown) => Promise<unknown>) => {
      contexts.push(context)
      return callback({ transaction: true })
    }
    const service = new AgentRunReadsService(store as never, runTransaction as never)

    await expect(service.summary(auth, '33333333-3333-4333-8333-333333333333')).resolves.toEqual(summary)
    await expect(service.list(auth, '44444444-4444-4444-8444-444444444444', {
      limit: 10,
      status: 'FAILED',
    })).resolves.toEqual({ items: [] })

    expect(contexts).toEqual([
      { tenantId: auth.tenantId, actorId: auth.actorId, requestId: '33333333-3333-4333-8333-333333333333' },
      { tenantId: auth.tenantId, actorId: auth.actorId, requestId: '44444444-4444-4444-8444-444444444444' },
    ])
    expect(store.summary).toHaveBeenCalledWith({ transaction: true }, auth.tenantId)
    expect(store.recent).toHaveBeenCalledWith({ transaction: true }, auth.tenantId, {
      limit: 10,
      status: 'FAILED',
    })
  })
})
