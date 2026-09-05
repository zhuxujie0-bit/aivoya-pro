// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AgentGrid } from './AgentGrid'
import { toKindSummaryMap } from './agent-run-helpers'
import { AGENTS, type AgentKey } from '@/data/mock'

const NO_TAKEOVER = Object.fromEntries(AGENTS.map((a) => [a.key, false])) as Record<AgentKey, boolean>

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class {
    readonly root = null
    readonly rootMargin = '0px'
    readonly thresholds = [0]
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords(): IntersectionObserverEntry[] { return [] }
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('toKindSummaryMap', () => {
  it('fills every AgentKey with zeroed counts when byKind only reports a subset (real "no record", not a guess)', () => {
    const map = toKindSummaryMap([
      { kind: 'zhibi', running: 2, succeededLast24Hours: 5, failedLast24Hours: 1 },
    ])

    expect(map.zhibi).toEqual({ kind: 'zhibi', running: 2, succeededLast24Hours: 5, failedLast24Hours: 1 })
    // xiwei 在 byKind 中没有记录 —— 必须补零，而不是留空/编造。
    // 今日执行数补 0（确实一次没跑），但成功率与平均耗时补 null：
    // 零次执行算不出成功率，补 0 会被读成「今天全失败」。
    expect(map.xiwei).toEqual({
      running: 0,
      succeededLast24Hours: 0,
      failedLast24Hours: 0,
      todayExecutionCount: 0,
      todaySuccessRate: null,
      todayAverageDurationMs: null,
    })
    for (const agent of AGENTS) {
      expect(map[agent.key]).toBeTruthy()
    }
  })
})

describe('AgentGrid', () => {
  it('renders 0 for kinds absent from byKind, instead of falling back to fixture numbers', () => {
    render(
      <AgentGrid
        onSelect={() => {}}
        takeover={NO_TAKEOVER}
        byKind={[{ kind: 'zhibi', running: 2, succeededLast24Hours: 5, failedLast24Hours: 1 }]}
        recent={[]}
      />,
    )

    // 析微（xiwei）没有 byKind 记录，三项指标都应显示 0。
    const xiweiHeading = screen.getByText('析微 · 产品分析')
    const xiweiCard = xiweiHeading.closest('div.group')
    expect(xiweiCard).not.toBeNull()
    const scoped = within(xiweiCard as HTMLElement)
    expect(scoped.getByText('近期暂无运行记录')).toBeTruthy()
    expect(scoped.getAllByText('0')).toHaveLength(3)

    // 执笔（zhibi）有真实记录，应显示对应数字而非补零。
    const zhibiHeading = screen.getByText('执笔 · 内容创作')
    const zhibiCard = zhibiHeading.closest('div.group')
    const zhibiScoped = within(zhibiCard as HTMLElement)
    expect(zhibiScoped.getByText('2')).toBeTruthy()
    expect(zhibiScoped.getByText('5')).toBeTruthy()
    expect(zhibiScoped.getByText('1')).toBeTruthy()
  })
})
