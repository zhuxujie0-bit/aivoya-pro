import { describe, expect, it } from 'vitest'
import { BrowserStateResponseSchema, TaskEnqueueResultSchema, TaskQueueStateSchema } from './ipc.js'

const failedState = {
  automation: {
    status: 'failed',
    uniqueCandidateCount: 0,
    reason: 'NAVIGATION_FAILED after 3 attempts: ERR_FAILED (-2)',
    userControlled: false,
    cancelled: false,
    phase: 'done',
    enrich: { done: 0, total: 0 },
  },
  browser: {
    attached: true,
    url: 'https://www.google.com/search?q=fasteners&udm=2',
    title: 'Google Images',
    loading: false,
  },
}

describe('BrowserStateResponseSchema', () => {
  it('accepts a failed navigation response and preserves its reason', () => {
    const result = BrowserStateResponseSchema.parse(failedState)

    expect(result.automation.status).toBe('failed')
    expect(result.automation.reason).toMatch(/ERR_FAILED/u)
    expect(result.automation.queuedPlanIds).toEqual([])
  })

  it('accepts a recovered paused task and plan-owned browser bounds', () => {
    expect(BrowserStateResponseSchema.parse({
      ...failedState,
      automation: { ...failedState.automation, status: 'paused', reason: undefined },
    }).automation.status).toBe('paused')
  })

  it('rejects incomplete or unknown browser automation state', () => {
    expect(() => BrowserStateResponseSchema.parse({
      ...failedState,
      automation: { ...failedState.automation, phase: 'unknown' },
    })).toThrow()

    expect(() => BrowserStateResponseSchema.parse({
      ...failedState,
      browser: { ...failedState.browser, injected: true },
    })).toThrow()
  })
})


describe('task queue IPC schemas', () => {
  const activePlanId = '40000000-0000-4000-8000-000000000001'
  const queuedPlanId = '40000000-0000-4000-8000-000000000002'

  it('parses ordered queue state and rejects invalid positions', () => {
    expect(TaskQueueStateSchema.parse({
      activePlanId,
      queued: [{ taskId: queuedPlanId, position: 1 }],
    })).toEqual({ activePlanId, queued: [{ taskId: queuedPlanId, position: 1 }] })
    expect(() => TaskQueueStateSchema.parse({
      activePlanId,
      queued: [{ taskId: queuedPlanId, position: 0 }],
    })).toThrow()
  })

  it('parses an atomic enqueue result', () => {
    const result = TaskEnqueueResultSchema.parse({
      activePlanId,
      queued: [{ taskId: queuedPlanId, position: 1 }],
      disposition: 'active',
      task: {
        id: activePlanId,
        draft: {
          originalInput: 'fasteners', companyRoles: ['distributor'], exclusions: [],
          location: { mode: 'global' }, targetCount: 20, channels: ['google_search'],
          images: [], confirmedFields: ['company_roles', 'market', 'target_count', 'channels'],
        },
        plan: null,
        status: 'queued',
        queueSeq: 1,
        checkpoint: null,
        lastError: null,
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
      },
    })
    expect(result.disposition).toBe('active')
  })
})
