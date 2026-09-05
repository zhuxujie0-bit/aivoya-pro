import { describe, expect, it, vi } from 'vitest'

import { createAgentRunsClient } from './agent-runs.js'
import { createApiClient } from './client.js'

const now = '2026-09-03T08:00:00.000Z'

describe('AgentRunsClient', () => {
  it('reads the summary and filtered recent runs with no-store cache semantics', async () => {
    const responses = [{
      statusCounts: {
        RUNNING: 1, SUCCEEDED: 2, FAILED: 0, CANCELLED: 0, BLOCKED: 0, ABORTED: 0,
      },
      completedLast24Hours: 2,
      lastUpdatedAt: now,
      today: { executionCount: 2, successRate: 1, averageDurationMs: 800 },
      byKind: [{
        kind: 'xiwei', running: 1, succeededLast24Hours: 2, failedLast24Hours: 0,
        todayExecutionCount: 2, todaySuccessRate: 1, todayAverageDurationMs: 800,
      }],
    }, {
      items: [{
        id: '11111111-1111-4111-8111-111111111111',
        kind: 'xiwei',
        status: 'RUNNING',
        createdAt: now,
        updatedAt: now,
        summary: null,
      }],
    }]
    const fetchImpl = vi.fn(async () => Response.json(responses.shift()))
    const client = createAgentRunsClient(createApiClient({
      baseUrl: 'https://api.test/api/v1',
      fetchImpl,
    }))

    await expect(client.summary()).resolves.toMatchObject({ completedLast24Hours: 2 })
    await expect(client.list({ limit: 10, status: 'RUNNING' })).resolves.toMatchObject({
      items: [{ kind: 'xiwei', status: 'RUNNING' }],
    })

    expect(fetchImpl.mock.calls.map(([url, init]) => [url, init?.method, init?.cache])).toEqual([
      ['https://api.test/api/v1/agent-runs/summary', 'GET', 'no-store'],
      ['https://api.test/api/v1/agent-runs?limit=10&status=RUNNING', 'GET', 'no-store'],
    ])
  })

  it('defaults the recent-run limit to twenty and rejects a response containing sensitive fields', async () => {
    const fetchImpl = vi.fn(async () => Response.json({
      items: [{
        id: '11111111-1111-4111-8111-111111111111',
        kind: 'xiwei',
        status: 'SUCCEEDED',
        createdAt: now,
        updatedAt: now,
        summary: null,
        goal: 'must not cross the API boundary',
      }],
    }))
    const client = createAgentRunsClient(createApiClient({
      baseUrl: 'https://api.test/api/v1',
      fetchImpl,
    }))

    await expect(client.list()).rejects.toThrow('API response schema mismatch')
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://api.test/api/v1/agent-runs?limit=20')
  })
})
