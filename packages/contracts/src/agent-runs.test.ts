import { describe, expect, it } from 'vitest'

import {
  agentRunListQuerySchema,
  agentRunRecentResponseSchema,
  agentRunSummaryResponseSchema,
} from './agent-runs.js'

const now = '2026-09-03T08:00:00.000Z'

describe('agent run read contracts', () => {
  it('accepts the complete summary projection and rejects missing status counters', () => {
    const summary = {
      statusCounts: {
        RUNNING: 2,
        SUCCEEDED: 4,
        FAILED: 1,
        CANCELLED: 0,
        BLOCKED: 0,
        ABORTED: 0,
      },
      completedLast24Hours: 3,
      lastUpdatedAt: now,
      today: { executionCount: 3, successRate: 0.75, averageDurationMs: 1200 },
      byKind: [{
        kind: 'xiwei', running: 1, succeededLast24Hours: 2, failedLast24Hours: 0,
        todayExecutionCount: 3, todaySuccessRate: 0.75, todayAverageDurationMs: 1200,
      }],
    }

    expect(agentRunSummaryResponseSchema.parse(summary)).toEqual(summary)
    expect(agentRunSummaryResponseSchema.safeParse({
      ...summary,
      statusCounts: { RUNNING: 2 },
    }).success).toBe(false)
  })

  it('accepts only the safe recent-run projection', () => {
    const response = {
      items: [{
        id: '11111111-1111-4111-8111-111111111111',
        kind: 'xiwei',
        status: 'FAILED',
        createdAt: now,
        updatedAt: now,
        summary: 'The run could not be completed.',
      }],
    }

    expect(agentRunRecentResponseSchema.parse(response)).toEqual(response)
    expect(agentRunRecentResponseSchema.safeParse({
      items: [{ ...response.items[0], goal: 'sensitive goal' }],
    }).success).toBe(false)
  })

  it('defaults and bounds list queries while treating an empty status as no filter', () => {
    expect(agentRunListQuerySchema.parse({})).toEqual({ limit: 20 })
    expect(agentRunListQuerySchema.parse({ limit: '100', status: '' })).toEqual({ limit: 100 })
    expect(agentRunListQuerySchema.parse({ status: 'RUNNING' })).toEqual({ limit: 20, status: 'RUNNING' })
    expect(agentRunListQuerySchema.safeParse({ limit: 0 }).success).toBe(false)
    expect(agentRunListQuerySchema.safeParse({ limit: 101 }).success).toBe(false)
    expect(agentRunListQuerySchema.safeParse({ status: 'completed' }).success).toBe(false)
  })
})
