import { describe, expect, it, vi } from 'vitest'

import { createWebAgentRunsClient } from './client.js'

describe('Web Agent runs client', () => {
  it('defaults to the relative canonical API and keeps browser credentials enabled', async () => {
    const fetchImpl = vi.fn(async () => Response.json({
      statusCounts: {
        RUNNING: 0, SUCCEEDED: 0, FAILED: 0, CANCELLED: 0, BLOCKED: 0, ABORTED: 0,
      },
      completedLast24Hours: 0,
      lastUpdatedAt: null,
      today: { executionCount: 0, successRate: null, averageDurationMs: null },
      byKind: [],
    }))

    const client = createWebAgentRunsClient({ apiBaseUrl: ' ', fetchImpl })
    await client.summary()

    expect(fetchImpl).toHaveBeenCalledWith('/api/v1/agent-runs/summary', expect.objectContaining({
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    }))
  })

  it('normalizes an origin-only base URL to the canonical API prefix', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ items: [] }))
    const client = createWebAgentRunsClient({ apiBaseUrl: 'https://api.aivoya.test///', fetchImpl })

    await client.list({ status: 'FAILED' })

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      'https://api.aivoya.test/api/v1/agent-runs?limit=20&status=FAILED',
    )
  })
})
