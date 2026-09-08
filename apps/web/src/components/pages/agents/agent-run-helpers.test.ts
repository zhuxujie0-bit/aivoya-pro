import { describe, expect, it } from 'vitest'

import { toTaskLogItems } from './agent-run-helpers'

describe('toTaskLogItems', () => {
  it('preserves canonical identity, status, summary, and running timestamps', () => {
    expect(toTaskLogItems([{
      id: '11111111-1111-4111-8111-111111111111',
      kind: 'xiwei',
      status: 'RUNNING',
      createdAt: '2026-09-08T10:00:00.000Z',
      updatedAt: '2026-09-08T10:01:00.000Z',
      summary: '正在读取产品资料',
    }])).toEqual([{
      id: '11111111-1111-4111-8111-111111111111',
      agentKey: 'xiwei',
      status: 'RUNNING',
      summary: '正在读取产品资料',
      startedAt: '2026-09-08T10:00:00.000Z',
      finishedAt: null,
    }])
  })
})
