// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { listGrowthRuns, type GrowthRunRecord } from '@/lib/products/client'
import Agents from './Agents'

vi.mock('@/lib/products/client', () => ({
  listGrowthRuns: vi.fn(),
  getGrowthRunAgentStats: vi.fn(),
}))

vi.mock('@/lib/agent-runs/use-agent-runs', () => ({
  useAgentRunsPolling: () => ({
    loading: false,
    error: false,
    stale: false,
    summary: {
      statusCounts: { RUNNING: 0, SUCCEEDED: 1, FAILED: 0, CANCELLED: 0, BLOCKED: 0, ABORTED: 0 },
      completedLast24Hours: 1,
      lastUpdatedAt: '2026-09-06T03:05:00.000Z',
      today: { executionCount: 1, successRate: 1, averageDurationMs: 60_000 },
      byKind: [{ kind: 'xiwei', running: 0, succeededLast24Hours: 1, failedLast24Hours: 0, todayExecutionCount: 1, todaySuccessRate: 1, todayAverageDurationMs: 60_000 }],
    },
    recent: [{ id: '11111111-1111-4111-8111-111111111111', kind: 'xiwei', status: 'SUCCEEDED', createdAt: '2026-09-06T03:00:00.000Z', updatedAt: '2026-09-06T03:01:00.000Z', summary: '页面拿到的真实 Agent 摘要' }],
  }),
}))

vi.mock('@/lib/jobs/use-related-jobs', () => ({
  useRelatedJobsPolling: () => ({ jobs: [], loading: false, error: false, stale: false }),
}))

vi.mock('@/lib/campaigns/client', () => ({
  approveCampaignReview: vi.fn(),
  listCampaignReviews: vi.fn(),
  listCampaigns: vi.fn(),
  rejectCampaignReview: vi.fn(),
}))

vi.mock('@/components/pages/agents/StatusBar', () => ({ StatusBar: () => null }))
vi.mock('@/components/pages/agents/AgentGrid', () => ({ AgentGrid: (props: { stats: readonly { agentKey: string; latest: { summary: string | null } | null }[]; loading: boolean; error: boolean }) => (
  <div data-testid="agent-grid-state">
    {props.loading ? '正在加载运行统计' : props.error ? '运行统计加载失败' : props.stats.find((item) => item.agentKey === 'xiwei')?.latest?.summary ?? '近期暂无运行记录'}
  </div>
) }))
vi.mock('@/components/pages/agents/TaskLog', () => ({ TaskLog: () => null }))
vi.mock('@/components/pages/agents/ReviewQueue', () => ({ ReviewQueue: () => null }))
vi.mock('@/components/pages/agents/AgentDrawer', () => ({ AgentDrawer: () => null }))

const RUN: GrowthRunRecord = {
  id: 'run-from-database-123456789',
  productId: 'product-from-database',
  productName: '接口返回的真实产品',
  status: 'failed',
  startedAt: '2026-09-06T03:00:00.000Z',
  finishedAt: '2026-09-06T03:05:00.000Z',
  steps: [
    { agentKey: 'xiwei', status: 'done', summary: '产品分析已完成', startedAt: '2026-09-06T03:00:00.000Z', finishedAt: '2026-09-06T03:01:00.000Z' },
    { agentKey: 'guanlan', status: 'pending', summary: null, startedAt: null, finishedAt: null },
    { agentKey: 'lieying', status: 'failed', summary: '买家发现服务失败', startedAt: '2026-09-06T03:01:00.000Z', finishedAt: '2026-09-06T03:02:00.000Z' },
    { agentKey: 'zhiyin', status: 'pending', summary: null, startedAt: null, finishedAt: null },
    { agentKey: 'zhibi', status: 'pending', summary: null, startedAt: null, finishedAt: null },
    { agentKey: 'shouheng', status: 'pending', summary: null, startedAt: null, finishedAt: null },
    { agentKey: 'feishu', status: 'pending', summary: null, startedAt: null, finishedAt: null },
    { agentKey: 'fupan', status: 'pending', summary: null, startedAt: null, finishedAt: null },
  ],
}

const RUNNING_RUN: GrowthRunRecord = {
  ...RUN,
  status: 'running',
  finishedAt: null,
  steps: RUN.steps.map((step) => (
    step.agentKey === 'guanlan' || step.agentKey === 'shouheng'
      ? { ...step, status: 'running' as const, summary: '正在执行', startedAt: '2026-09-06T03:01:00.000Z', finishedAt: null }
      : step
  )),
}

function renderAgents() {
  return render(<Agents />)
}

beforeEach(() => {
  vi.mocked(listGrowthRuns).mockResolvedValue({ runs: [RUN] })
  vi.stubGlobal('IntersectionObserver', class {
    readonly root = null
    readonly rootMargin = '0px'
    readonly thresholds = [0]
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords(): IntersectionObserverEntry[] { return [] }
  })
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    media: '',
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return false },
  }))
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

describe('Agents growth-run orchestration canvas', () => {
  it('renders each node from the persisted step status and identifies the persisted run', async () => {
    renderAgents()

    const xiwei = await screen.findByTestId('growth-run-node-xiwei')
    const lieying = screen.getByTestId('growth-run-node-lieying')
    const guanlan = screen.getByTestId('growth-run-node-guanlan')
    expect(xiwei.textContent).toContain('已完成')
    expect(lieying.textContent).toContain('失败')
    expect(guanlan.textContent).toContain('待执行')
    expect(screen.getByTestId('growth-run-product').textContent).toContain('接口返回的真实产品')
    expect(screen.getByTestId('growth-run-id').textContent).toContain('run-from-dat…456789')

    fireEvent.pointerMove(within(xiwei).getByRole('button'), { clientX: 20, clientY: 20 })
    expect((await screen.findByTestId('growth-run-summary-xiwei')).textContent).toContain('产品分析已完成')
    expect(screen.queryByText(/演示数据/)).toBeNull()
    expect(screen.getByTestId('agent-grid-state').textContent).toContain('页面拿到的真实 Agent 摘要')
  })

  it('emphasizes running nodes only, including the human-authorization diamond', async () => {
    vi.mocked(listGrowthRuns).mockResolvedValue({ runs: [RUNNING_RUN] })
    renderAgents()

    const guanlan = await screen.findByTestId('growth-run-node-guanlan')
    const shouheng = screen.getByTestId('growth-run-node-shouheng')
    const xiwei = screen.getByTestId('growth-run-node-xiwei')
    const guanlanButton = within(guanlan).getByRole('button')
    const shouhengButton = within(shouheng).getByRole('button')
    const xiweiButton = within(xiwei).getByRole('button')

    // 辉光标记：running 节点带 animate-growth-node-glow，done 节点没有。
    // 矩形节点的辉光就挂在 button 本身；守衡菱形的辉光挂在 button 内部
    // 那块旋转 45° 的可视卡片上，两处都要用 growth-run-node-glow-* 断言。
    expect(guanlanButton.getAttribute('data-running')).toBe('true')
    expect(screen.getByTestId('growth-run-node-glow-guanlan').className).toContain('animate-growth-node-glow')
    expect(within(guanlan).getByText('运行中')).toBeTruthy()

    expect(shouhengButton.getAttribute('data-running')).toBe('true')
    expect(screen.getByTestId('growth-run-node-glow-shouheng').className).toContain('animate-growth-node-glow')

    expect(xiweiButton.getAttribute('data-running')).toBeNull()
    expect(screen.getByTestId('growth-run-node-glow-xiwei').className).not.toContain('animate-growth-node-glow')
  })

  it('lights only the edge flowing into the running node and keeps not-yet-reached edges quiet', async () => {
    vi.mocked(listGrowthRuns).mockResolvedValue({ runs: [RUNNING_RUN] })
    renderAgents()

    await screen.findByTestId('growth-run-node-guanlan')

    // e1: xiwei（done）-> guanlan（running）——这是当前唯一的活跃边。
    const e1 = screen.getByTestId('growth-run-edge-flow-e1')
    expect(e1.getAttribute('data-edge-tier')).toBe('active')
    expect(e1.className.baseVal).toContain('animate-growth-edge-flow')

    // e2: guanlan 自己还在 running、没 done，数据还没流出这条边。
    const e2 = screen.getByTestId('growth-run-edge-flow-e2')
    expect(e2.getAttribute('data-edge-tier')).toBe('idle')
    expect(e2.className.baseVal).not.toContain('animate-growth-edge-flow')

    // e8 是回流虚线，背后逻辑未实现，固定归为「未到达」，即使跑起来也保持安静。
    expect(screen.getByTestId('growth-run-edge-flow-e8').getAttribute('data-edge-tier')).toBe('idle')
  })

  it('keeps all eight edge flow layers present without a run, all quiet until reached', async () => {
    vi.mocked(listGrowthRuns).mockResolvedValue({ runs: [] })
    renderAgents()

    const flowLayers = await screen.findAllByTestId(/^growth-run-edge-flow-e[1-8]$/)

    expect(flowLayers).toHaveLength(8)
    expect(flowLayers.map((layer) => layer.getAttribute('data-testid'))).toEqual([
      'growth-run-edge-flow-e1',
      'growth-run-edge-flow-e2',
      'growth-run-edge-flow-e3',
      'growth-run-edge-flow-e4',
      'growth-run-edge-flow-e5',
      'growth-run-edge-flow-e6',
      'growth-run-edge-flow-e7',
      'growth-run-edge-flow-e8',
    ])
    // 没有 run 时全部 8 条都还没被走到，统一归为「未到达」，静止不流动。
    expect(flowLayers.every((layer) => layer.getAttribute('data-edge-tier') === 'idle')).toBe(true)
    expect(flowLayers.every((layer) => !layer.className.baseVal.includes('animate-growth-edge-flow'))).toBe(true)
    expect(screen.getByText('尚无运行记录')).toBeTruthy()
  })

  it('shows a distinct failure state when the history request fails', async () => {
    vi.mocked(listGrowthRuns).mockRejectedValue(new Error('network down'))
    renderAgents()

    expect((await screen.findByRole('alert')).textContent).toContain('运行记录加载失败，请稍后重试')
    expect(screen.queryByText('尚无运行记录')).toBeNull()
    expect(screen.queryByText(/演示数据/)).toBeNull()
  })

  it('shows loading and empty states without inventing a run', async () => {
    let resolve: ((value: { runs: readonly GrowthRunRecord[] }) => void) | undefined
    vi.mocked(listGrowthRuns).mockImplementation(() => new Promise((res) => { resolve = res }))
    renderAgents()
    expect(screen.getByText('正在加载运行记录')).toBeTruthy()
    expect(screen.queryByText(/演示数据/)).toBeNull()

    resolve?.({ runs: [] })
    await waitFor(() => expect(screen.getByText('尚无运行记录')).toBeTruthy())
    expect(screen.getByTestId('growth-run-node-xiwei').textContent).toContain('待执行')
    expect(screen.queryByText(/演示数据/)).toBeNull()
  })
})
