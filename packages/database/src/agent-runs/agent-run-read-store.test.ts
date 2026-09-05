import { describe, expect, it, vi } from 'vitest'

import { AgentRunReadStore } from './agent-run-read-store.js'

const now = new Date('2026-09-03T08:00:00.000Z')

describe('AgentRunReadStore', () => {
  it('normalizes the restricted summary row into the public contract shape', async () => {
    const queryRaw = vi.fn().mockResolvedValue([{
      statusCounts: {
        RUNNING: 1, SUCCEEDED: 2, FAILED: 3, CANCELLED: 4, BLOCKED: 5, ABORTED: 6,
      },
      completedLast24Hours: 2n,
      lastUpdatedAt: now,
      today: { executionCount: 3, successRate: 0.5, averageDurationMs: 1200 },
      byKind: [{
        kind: 'xiwei', running: 1, succeededLast24Hours: 2, failedLast24Hours: 3,
        todayExecutionCount: 3, todaySuccessRate: 0.5, todayAverageDurationMs: 1200,
      }],
    }])
    const store = new AgentRunReadStore()

    await expect(store.summary({ $queryRaw: queryRaw } as never, '11111111-1111-4111-8111-111111111111'))
      .resolves.toEqual({
        statusCounts: {
          RUNNING: 1, SUCCEEDED: 2, FAILED: 3, CANCELLED: 4, BLOCKED: 5, ABORTED: 6,
        },
        completedLast24Hours: 2,
        lastUpdatedAt: now.toISOString(),
        today: { executionCount: 3, successRate: 0.5, averageDurationMs: 1200 },
        byKind: [{
          kind: 'xiwei', running: 1, succeededLast24Hours: 2, failedLast24Hours: 3,
          todayExecutionCount: 3, todaySuccessRate: 0.5, todayAverageDurationMs: 1200,
        }],
      })
  })

  it('normalizes only the six recent-run projection fields', async () => {
    const queryRaw = vi.fn().mockResolvedValue([{
      id: '11111111-1111-4111-8111-111111111111',
      kind: 'guanlan',
      status: 'FAILED',
      createdAt: now,
      updatedAt: now,
      summary: 'Safe failure.',
    }])
    const store = new AgentRunReadStore()

    await expect(store.recent(
      { $queryRaw: queryRaw } as never,
      '22222222-2222-4222-8222-222222222222',
      { limit: 10, status: 'FAILED' },
    )).resolves.toEqual([{
      id: '11111111-1111-4111-8111-111111111111',
      kind: 'guanlan',
      status: 'FAILED',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      summary: 'Safe failure.',
    }])
  })

  it('keeps an empty tenant summary as zero execution count with nullable rate and duration', async () => {
    const queryRaw = vi.fn().mockResolvedValue([{
      statusCounts: {
        RUNNING: 0, SUCCEEDED: 0, FAILED: 0, CANCELLED: 0, BLOCKED: 0, ABORTED: 0,
      },
      completedLast24Hours: 0n,
      lastUpdatedAt: null,
      today: { executionCount: 0, successRate: null, averageDurationMs: null },
      byKind: [],
    }])
    const store = new AgentRunReadStore()

    await expect(store.summary({ $queryRaw: queryRaw } as never, '33333333-3333-4333-8333-333333333333'))
      .resolves.toEqual({
        statusCounts: {
          RUNNING: 0, SUCCEEDED: 0, FAILED: 0, CANCELLED: 0, BLOCKED: 0, ABORTED: 0,
        },
        completedLast24Hours: 0,
        lastUpdatedAt: null,
        today: { executionCount: 0, successRate: null, averageDurationMs: null },
        byKind: [],
      })
  })
})
