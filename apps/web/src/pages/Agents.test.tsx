// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { listGrowthRuns, type GrowthRunRecord } from '@/lib/products/client'
import Agents from './Agents'

vi.mock('@/lib/products/client', () => ({
  listGrowthRuns: vi.fn(),
}))

vi.mock('@/lib/agent-runs/use-agent-runs', () => ({
  useAgentRunsPolling: () => ({ loading: false, error: false, summary: null, recent: [], stale: false }),
}))

vi.mock('@/lib/campaigns/client', () => ({
  approveCampaignReview: vi.fn(),
  listCampaignReviews: vi.fn(),
  listCampaigns: vi.fn(),
  rejectCampaignReview: vi.fn(),
}))

vi.mock('@/components/pages/agents/StatusBar', () => ({ StatusBar: () => null }))
vi.mock('@/components/pages/agents/AgentGrid', () => ({ AgentGrid: () => null }))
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
