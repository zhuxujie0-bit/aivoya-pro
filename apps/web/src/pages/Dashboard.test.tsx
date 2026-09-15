// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import Dashboard from './Dashboard'
import { setSession } from '@/lib/team/session'
import { useDashboardAnalytics } from '@/components/pages/dashboard/useDashboardAnalytics'
import { useDashboardKpis } from '@/components/pages/dashboard/useDashboardKpis'
import type { DashboardAnalytics } from '@/lib/dashboard-analytics/client'

vi.mock('@/components/pages/dashboard/useDashboardAnalytics', () => ({
  useDashboardAnalytics: vi.fn(),
}))

vi.mock('@/components/pages/dashboard/useDashboardKpis', () => ({
  useDashboardKpis: vi.fn(),
}))

const FUNNEL_KEYS = ['discovered', 'verified', 'reached', 'opened', 'replied', 'inquiry', 'deal']

function analyticsWith(values: number[] = [0, 0, 0, 0, 0, 0, 0]): DashboardAnalytics {
  return {
    ok: true,
    range: '30d',
    asOf: '2026-09-06T12:00:00.000Z',
    funnel: FUNNEL_KEYS.map((key, index) => ({
      key,
      label: key,
      value: values[index] ?? 0,
      rateFromPrev: index > 0 && (values[index - 1] ?? 0) > 0 ? ((values[index] ?? 0) / (values[index - 1] ?? 1)) * 100 : null,
      definition: key,
    })),
    previousFunnel: FUNNEL_KEYS.map((key) => ({ key, value: 0 })),
    channels: [
      { key: 'email', name: 'Email', value: 0, replyRate: 0, color: '#D98E2B' },
      { key: 'linkedin', name: 'LinkedIn', value: 0, replyRate: 0, color: '#2B6C9C' },
      { key: 'whatsapp', name: 'WhatsApp', value: 0, replyRate: 0, color: '#3D9A63' },
    ],
    markets: [],
    summary: {
      verified: { value: values[1] ?? 0, passRate: null },
      inquiries: { value: values[5] ?? 0, delta: 0 },
      deals: { count: values[6] ?? 0, amount: 0, currency: 'USD', deltaPct: null },
    },
  }
}

function mockKpis(overrides: Partial<ReturnType<typeof useDashboardKpis>> = {}): ReturnType<typeof useDashboardKpis> {
  return {
    loading: false,
    leadsError: false,
    campaignsError: false,
    kpis: { leadCount: 0, activeCampaigns: 0, totalSent: 0, totalReplied: 0, replyRate: 0 },
    ...overrides,
  }
}

function cardText(label: string): string {
  return screen.getByText(label).parentElement?.parentElement?.textContent ?? ''
}

beforeEach(() => {
  const values = new Map<string, string>()
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      clear: () => values.clear(),
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => values.delete(key),
      setItem: (key: string, value: string) => values.set(key, value),
    },
  })
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.stubGlobal('IntersectionObserver', class {
    readonly root = null
    readonly rootMargin = '0px'
    readonly thresholds = [0]
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords(): IntersectionObserverEntry[] { return [] }
  })
  vi.mocked(useDashboardKpis).mockReturnValue(mockKpis())
  vi.mocked(useDashboardAnalytics).mockReturnValue({ loading: false, error: null, analytics: analyticsWith() })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Dashboard identity', () => {
  it('greets the user from the formal login session', () => {
    setSession({
      userId: '10000000-0000-4000-8000-000000000001',
      email: 'workspace-admin@aivoya.syzqai.com',
      displayName: 'Aivoya Workspace Admin',
      role: 'admin',
      functions: [],
      authMethod: 'password',
    })

    render(<MemoryRouter><Dashboard /></MemoryRouter>)

    expect(screen.getByText(/早安，Aivoya Workspace Admin/)).toBeTruthy()
    expect(screen.queryByText(/早安，张睿/)).toBeNull()
  })

  it('shows — for failed KPI sources instead of falling back to mock numbers', () => {
    vi.mocked(useDashboardKpis).mockReturnValue(mockKpis({
      leadsError: true,
      campaignsError: true,
      kpis: { leadCount: null, activeCampaigns: null, totalSent: null, totalReplied: null, replyRate: null },
    }))
    vi.mocked(useDashboardAnalytics).mockReturnValue({ loading: false, error: '接口失败', analytics: null })

    render(<MemoryRouter><Dashboard /></MemoryRouter>)

    // 收敛改造（2026-09-14）：首页 KPI 卡片行收敛为 4 张——客户库客户 / 已验证线索 /
    // 触达发送总量 / 回复（原「活跃询盘」「本月成交」两张卡片已隐藏，不再渲染）。
    expect(cardText('客户库客户')).toContain('—')
    expect(cardText('已验证线索')).toContain('—')
    expect(cardText('触达发送总量')).toContain('—')
    expect(cardText('回复')).toContain('—')
    expect(screen.queryByText('活跃询盘')).toBeNull()
    expect(screen.queryByText('本月成交')).toBeNull()
    expect(screen.queryByText('12,847')).toBeNull()
    expect(screen.queryByText('3,296')).toBeNull()
    expect(screen.queryByText('$486K')).toBeNull()
  })

  it('shows the real figures, not a count-up frozen at its 0 starting value', async () => {
    // 上面那条「空数据显示 0」会因为错误的原因通过：beforeEach 的 IntersectionObserver
    // 空桩永远不回调，useInView 恒为 false，count-up 从不启动，于是任何数值都渲染成 0。
    // 这里换一个会立刻报告「已进入视口」的桩，卡片才真正走一遍取数到渲染。
    vi.stubGlobal('IntersectionObserver', class {
      readonly root = null
      readonly rootMargin = '0px'
      readonly thresholds = [0]
      constructor(private readonly callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.callback([{ target, isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }
      unobserve() {}
      disconnect() {}
      takeRecords(): IntersectionObserverEntry[] { return [] }
    })
    vi.mocked(useDashboardKpis).mockReturnValue(mockKpis({
      kpis: { leadCount: 1500, activeCampaigns: 9, totalSent: 14, totalReplied: 10, replyRate: (10 / 14) * 100 },
    }))
    vi.mocked(useDashboardAnalytics).mockReturnValue({
      loading: false,
      error: null,
      analytics: analyticsWith([22838, 19275, 10, 0, 2, 12, 0]),
    })

    render(<MemoryRouter><Dashboard /></MemoryRouter>)

    await waitFor(() => expect(cardText('已验证线索')).toContain('19,275'))
    expect(cardText('客户库客户')).toContain('1,500')
    expect(cardText('触达发送总量')).toContain('14')
    // 回复卡片显示回复封数（10），不再显示回复率百分比——16 封样本量算不出有意义的百分比。
    expect(cardText('回复')).toContain('10')
  })

  it('shows zero for an empty but successful data response', () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>)

    expect(cardText('客户库客户')).toContain('0')
    expect(cardText('已验证线索')).toContain('0')
    expect(cardText('触达发送总量')).toContain('0')
    expect(cardText('回复')).toContain('0')
  })
})

describe('Dashboard world map disclosure', () => {
  it('expands the collapsed map by clicking anywhere on the header row, not just the chevron icon', () => {
    // 第二轮修复：原来只有一个 24px 的 Chevron 图标能点开地图。现在整条标题栏都是点击目标，
    // Chevron 只是折叠/展开状态的视觉指示。这里故意点标题文字所在的行（不是 chevron 本身），
    // 证明命中目标已经放大到整条 block。
    render(<MemoryRouter><Dashboard /></MemoryRouter>)

    const header = screen.getByRole('button', { name: '世界地图客户分布' })
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('暂无市场分布')).toBeNull()

    // 点标题栏里的描述文字节点，而不是 chevron 图标——验证整条 block 都能触发展开。
    fireEvent.click(screen.getByText('按线索关联公司的国家字段聚合'))

    expect(header.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('暂无市场分布')).toBeTruthy()

    fireEvent.click(header)
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('暂无市场分布')).toBeNull()
  })

  it('keeps the InfoTip click from also toggling the map disclosure', () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>)

    const header = screen.getByRole('button', { name: '世界地图客户分布' })
    fireEvent.click(within(header).getByRole('button', { name: '口径说明' }))

    expect(header.getAttribute('aria-expanded')).toBe('false')
  })

  it('expands the map via keyboard (Enter) on the header row', () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>)

    const header = screen.getByRole('button', { name: '世界地图客户分布' })
    fireEvent.keyDown(header, { key: 'Enter' })

    expect(header.getAttribute('aria-expanded')).toBe('true')
  })
})
