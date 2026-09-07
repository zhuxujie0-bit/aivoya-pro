// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AgentGrid } from './AgentGrid'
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

describe('AgentGrid', () => {
  it('renders 0 for kinds with no growth-run record, instead of falling back to fixture numbers', () => {
    render(
      <AgentGrid
        onSelect={() => {}}
        takeover={NO_TAKEOVER}
        stats={[
          { agentKey: 'zhibi', running: 2, succeededLast24Hours: 5, failedLast24Hours: 1, latest: { status: 'done', summary: '内容已生成', finishedAt: '2026-09-07T10:00:00.000Z' } },
        ]}
        loading={false}
        error={false}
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

  it('shows the concrete growth-run summary in the card', () => {
    render(
      <AgentGrid
        onSelect={() => {}}
        takeover={NO_TAKEOVER}
        stats={[{ agentKey: 'xiwei', running: 0, succeededLast24Hours: 1, failedLast24Hours: 0, latest: { status: 'done', summary: '这段摘要来自真实 growth-run', finishedAt: '2026-09-07T10:00:00.000Z' }}]}
        loading={false}
        error={false}
      />,
    )

    expect(screen.getByText('[成功] 这段摘要来自真实 growth-run')).toBeTruthy()
    expect(screen.queryByText('（无摘要）')).toBeNull()
  })

  it('visually marks a running card without marking an idle card', () => {
    render(
      <AgentGrid
        onSelect={() => {}}
        takeover={NO_TAKEOVER}
        stats={[
          { agentKey: 'xiwei', running: 1, succeededLast24Hours: 0, failedLast24Hours: 0, latest: { status: 'running', summary: '正在执行', finishedAt: null } },
          { agentKey: 'zhibi', running: 0, succeededLast24Hours: 1, failedLast24Hours: 0, latest: { status: 'done', summary: '内容已生成', finishedAt: '2026-09-07T10:00:00.000Z' } },
        ]}
        loading={false}
        error={false}
      />,
    )

    const xiweiCard = screen.getByTestId('agent-card-xiwei')
    const zhibiCard = screen.getByTestId('agent-card-zhibi')
    expect(xiweiCard.getAttribute('data-running')).toBe('true')
    // 卡片是完全静态的（铭哥明确要求"下方模块保持不动"）：running 只用
    // 析微（xiwei）自己的主题色 #265947 = rgb(38, 89, 71) 描一个实边框，
    // 不带任何动画 class——这条断言就是防止有人把辉光动效重新加回卡片。
    expect(xiweiCard.className).not.toContain('animate-growth-node-glow')
    expect(xiweiCard.style.borderColor).toBe('rgb(38, 89, 71)')
    expect(zhibiCard.getAttribute('data-running')).toBeNull()
    expect(zhibiCard.style.borderColor).toBe('')
  })

  it('shows a failure state instead of an empty-record state when stats fail', () => {
    render(<AgentGrid onSelect={() => {}} takeover={NO_TAKEOVER} stats={[]} loading={false} error />)

    expect(screen.getAllByText('运行记录加载失败，请稍后重试')).toHaveLength(AGENTS.length)
    expect(screen.queryByText('近期暂无运行记录')).toBeNull()
  })
})
