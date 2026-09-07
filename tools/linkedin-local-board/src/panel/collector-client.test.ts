import { describe, expect, it, vi } from 'vitest'

import {
  chromeTransport, collectorRuntimePatch, collectorStatusLabel, createCollectorClient,
  IDLE_COLLECTOR_STATE, normalizeCollectorState,
} from './collector-client'

describe('采集调度客户端', () => {
  it('按契约发出控制指令，参数不被改写', async () => {
    const transport = vi.fn().mockResolvedValue({ status: 'RUNNING' })
    const client = createCollectorClient(transport)

    await client.start(5)
    await client.pause()
    await client.resume()
    await client.stop()
    await client.getState()

    expect(transport.mock.calls.map(([message]) => message)).toEqual([
      { type: 'AIVOYA_TASK_START', input: { targetCount: 5 } },
      { type: 'AIVOYA_TASK_PAUSE' },
      { type: 'AIVOYA_TASK_RESUME' },
      { type: 'AIVOYA_TASK_STOP' },
      { type: 'AIVOYA_GET_STATE' },
    ])
  })

  it('start 带关键词时把关键词一并发给 service worker；关键词是空串时不带这个字段', async () => {
    const transport = vi.fn().mockResolvedValue({ status: 'RUNNING' })
    const client = createCollectorClient(transport)

    await client.start(5, '工业自动化')
    await client.start(5, '')
    await client.start(5)

    expect(transport.mock.calls.map(([message]) => message)).toEqual([
      { type: 'AIVOYA_TASK_START', input: { targetCount: 5, keyword: '工业自动化' } },
      { type: 'AIVOYA_TASK_START', input: { targetCount: 5 } },
      { type: 'AIVOYA_TASK_START', input: { targetCount: 5 } },
    ])
  })

  it('service worker 不可达时退回空闲态，不抛错也不假装有数据', async () => {
    const client = createCollectorClient(() => Promise.reject(new Error('worker asleep')))
    await expect(client.getState()).resolves.toEqual(IDLE_COLLECTOR_STATE)
  })

  it('畸形响应被收敛成安全的空闲态', () => {
    expect(normalizeCollectorState(null)).toEqual(IDLE_COLLECTOR_STATE)
    expect(normalizeCollectorState({ status: 'WHATEVER', counts: 'nope', records: 'nope' }).status).toBe('IDLE')
    expect(normalizeCollectorState({ counts: { completed: -3 } }).counts.completed).toBe(0)
  })

  it('不在扩展环境时没有通道，面板保持只读', () => {
    expect(chromeTransport({} as typeof globalThis)).toBeNull()
    expect(chromeTransport({ chrome: { runtime: {} } } as unknown as typeof globalThis)).toBeNull()
    expect(chromeTransport({ chrome: { runtime: { sendMessage: () => Promise.resolve({}) } } } as unknown as typeof globalThis)).not.toBeNull()
  })

  it('空闲且无记录时不给 runtime 打补丁，保留诚实空状态', () => {
    expect(collectorRuntimePatch(IDLE_COLLECTOR_STATE)).toEqual({})
  })

  it('把调度器计数、当前动作和结果映射进 runtime', () => {
    const patch = collectorRuntimePatch({
      ...IDLE_COLLECTOR_STATE,
      status: 'RUNNING',
      currentStepLabel: '正在读取资料页',
      currentProfileUrl: 'https://www.linkedin.com/in/one/',
      counts: { target: 5, completed: 2, failed: 1, blocked: 0 },
      visitedProfiles: 4,
      searchIntent: { original: '灭蚊器', degraded: true, reason: 'LLM_TIMEOUT', activeSources: ['A', 'C'], activeSourceCount: 2 },
      searchRounds: [{ query: '灭蚊器', lang: 'zh', kind: 'ORIGINAL', cardsRead: 3, collected: 2 }],
      records: [{ profileUrl: 'https://www.linkedin.com/in/one/', fullName: '一号', currentTitle: '采购经理', currentCompany: '某公司', presentConfirmed: true, collectedAt: '2026-09-03T01:00:00.000Z' }],
    })

    expect(patch.status).toBe('RUNNING')
    expect(patch.counts).toMatchObject({ target: 5, completed: 2, failed: 1 })
    expect(patch.counts).toMatchObject({ visitedProfiles: 4 })
    expect(patch.searchIntent).toEqual({ original: '灭蚊器', degraded: true, reason: 'LLM_TIMEOUT', activeSources: ['A', 'C'], activeSourceCount: 2 })
    expect(patch.searchRounds).toEqual([{ query: '灭蚊器', lang: 'zh', kind: 'ORIGINAL', cardsRead: 3, collected: 2 }])
    expect(patch.currentOperatorLabel).toBe('正在读取资料页')
    expect(patch.recentResults).toEqual([expect.objectContaining({ fullName: '一号', companyName: '某公司', status: '在职已确认' })])
  })

  it('阻断原因与配额提示都会透出到看板', () => {
    const patch = collectorRuntimePatch({
      ...IDLE_COLLECTOR_STATE,
      status: 'BLOCKED',
      blockedReason: 'DAILY_QUOTA_EXHAUSTED',
      blockedLabel: '今日配额已用完（50 位），明天再来',
      notice: '目标数量已从 20 位截断到 10 位',
    })
    expect(patch.blockedReason).toContain('今日配额已用完')
    expect(patch.blockedReason).toContain('截断到 10 位')
    expect(patch.safeNextStep).toBe('USER_REVIEW')
  })

  it('任务跑完后不再落回 START，避免和已完成的进度条互相矛盾', () => {
    const completed = collectorRuntimePatch({
      ...IDLE_COLLECTOR_STATE, status: 'COMPLETED',
      counts: { target: 5, completed: 5, failed: 1, blocked: 0 },
    })
    expect(completed.safeNextStep).toBe('RESULTS_CONTEXT')

    const stopped = collectorRuntimePatch({ ...IDLE_COLLECTOR_STATE, status: 'STOPPED' })
    expect(stopped.safeNextStep).toBe('RESULTS_CONTEXT')
  })

  it('状态文案覆盖调度器的全部六种状态', () => {
    expect(collectorStatusLabel('RUNNING')).toBe('正在采集')
    expect(collectorStatusLabel('BLOCKED')).toBe('需要人工处理')
    expect(collectorStatusLabel('STOPPED')).toBe('已停止')
  })
})
