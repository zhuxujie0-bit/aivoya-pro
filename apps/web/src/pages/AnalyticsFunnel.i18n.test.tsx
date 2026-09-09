// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LanguageProvider, useLanguage } from '@/i18n/LanguageProvider'
import { CompareFunnel } from '@/components/pages/analytics/CompareFunnel'
import { StageInsights } from '@/components/pages/analytics/StageInsights'
import { GrowthFunnel } from '@/components/pages/dashboard/GrowthFunnel'
import { useDashboardAnalytics } from '@/components/pages/dashboard/useDashboardAnalytics'
import { handleAnalyticsRequest, type AnalyticsContext } from '@/server/analytics-api'
import { handleDashboardAnalyticsRequest } from '@/server/dashboard-analytics-api'
import Analytics from './Analytics'

vi.mock('@/lib/campaigns/client', () => ({
  listCampaigns: vi.fn().mockResolvedValue({ ok: true, campaigns: [] }),
}))

const chineseLabels = ['发现', '验证', '触达', '打开', '回复', '询盘', '成交']
const englishLabels = ['Discovered', 'Verified', 'Reached', 'Opened', 'Replied', 'Inquiry', 'Deal']

function contextFor(populated = false): AnalyticsContext {
  const at = new Date('2026-09-05T12:00:00.000Z')
  const findMany = async () => []
  return {
    now: () => new Date('2026-09-06T12:00:00.000Z'),
    actorResolver: { resolve: async () => ({ tenantId: 'tenant-a', userId: 'user-a', role: 'sales' }) },
    prisma: {
      lead: { findMany: async () => populated ? [
        { id: 'lead-a', companyId: 'company-a', verificationStatus: 'verified', createdAt: at },
        { id: 'lead-b', companyId: 'company-a', verificationStatus: 'unknown', createdAt: at },
      ] : [] },
      verificationResult: { findMany },
      // 本分支的渠道聚合按活动步骤的真实渠道统计，不再按线索上的静态字段猜；
      // 这张表 main 上的实现不查，所以原来的 fixture 没有它。
      campaignStep: { findMany },
      sendJob: { findMany },
      interactionEvent: { findMany },
      conversation: { findMany },
      message: { findMany },
      deal: { findMany },
      campaign: { findMany },
      company: { findMany },
    } as unknown as AnalyticsContext['prisma'],
  }
}

function LanguageControls() {
  const { setLocale } = useLanguage()
  return <><button onClick={() => setLocale('en')}>English</button><button onClick={() => setLocale('zh')}>Chinese</button></>
}

function DashboardChart() {
  const { analytics, loading, error } = useDashboardAnalytics('30d')
  return <GrowthFunnel stages={analytics?.funnel ?? []} compare loading={loading} error={error} />
}

beforeEach(() => {
  localStorage.clear()
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({ matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('standard funnel copy from the real analytics producers', () => {
  it('translates every zero-value Analytics stage without refetching or resetting comparison', async () => {
    const context = contextFor()
    const fetcher = vi.fn(async (input: RequestInfo | URL) => handleAnalyticsRequest(new Request(new URL(String(input), 'http://localhost')), context))
    vi.stubGlobal('fetch', fetcher)
    render(<LanguageProvider><MemoryRouter><LanguageControls /><Analytics /></MemoryRouter></LanguageProvider>)

    await screen.findByText('发现', { selector: 'span' })
    for (const label of chineseLabels) expect(screen.getByText(label, { selector: 'span' })).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: '对比上期' }))
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    for (const label of englishLabels) expect(screen.getByText(label, { selector: 'span' })).toBeTruthy()
    for (const label of chineseLabels) expect(screen.queryByText(label)).toBeNull()
    expect(screen.getByRole('switch', { name: 'Compare previous period' }).getAttribute('aria-checked')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: 'Chinese' }))
    for (const label of chineseLabels) expect(screen.getByText(label, { selector: 'span' })).toBeTruthy()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toBe('/api/v1/analytics/overview?range=30d')
  })

  it('uses translated stage names inside populated Analytics insights', async () => {
    const context = contextFor(true)
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => handleAnalyticsRequest(new Request(new URL(String(input), 'http://localhost')), context)))
    render(<LanguageProvider><MemoryRouter><LanguageControls /><Analytics /></MemoryRouter></LanguageProvider>)

    await screen.findByText('发现→验证 转化 50.0%')
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(screen.getByText('Discovered→Verified conversion: 50.0%')).toBeTruthy()
    expect(screen.getByText('Verified stage improved 0.0pt from the previous period')).toBeTruthy()
    expect(screen.queryByText(/发现|验证阶段/)).toBeNull()
  })

  it('translates Dashboard stage labels and tooltip definitions without refetching', async () => {
    const context = contextFor(true)
    const fetcher = vi.fn(async (input: RequestInfo | URL) => handleDashboardAnalyticsRequest(new Request(new URL(String(input), 'http://localhost')), context))
    vi.stubGlobal('fetch', fetcher)
    render(<LanguageProvider><LanguageControls /><DashboardChart /></LanguageProvider>)

    await screen.findByText('验证')
    fireEvent.focus(screen.getByText('验证').parentElement!)
    await screen.findAllByText('时间窗口内有 verified Lead 或 VerificationResult 的线索')
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(screen.getByText('Verified')).toBeTruthy()
    expect(screen.getAllByText('Leads verified during the selected time window').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Chinese' }))
    expect(screen.getAllByText('时间窗口内有 verified Lead 或 VerificationResult 的线索').length).toBeGreaterThan(0)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toBe('/api/v1/dashboard/analytics?range=30d')
  })

  it('preserves untagged supplied labels, definitions, and unknown stage identities', async () => {
    localStorage.setItem('aivoya_locale', 'en')
    const stages = [
      { key: 'discovered', label: '发现', definition: '时间窗口内新建的 Lead', value: 4, prev: 3, rateFromPrev: null, deltaPt: null },
      { key: 'verified', label: '自定义验证阶段', definition: '客户原始说明', value: 2, prev: 1, rateFromPrev: 50, deltaPt: 10 },
      { key: 'constructor', copySource: 'analytics_funnel', label: '自定义继承键', definition: '未知阶段说明', value: 1, prev: 0, rateFromPrev: 25, deltaPt: null },
    ]
    const view = render(<LanguageProvider><CompareFunnel compare funnel={stages} /><StageInsights funnel={stages} /></LanguageProvider>)
    expect(screen.getByText('发现')).toBeTruthy()
    expect(screen.getByText('自定义验证阶段')).toBeTruthy()
    expect(screen.getByText('自定义继承键')).toBeTruthy()
    expect(screen.getAllByText('发现→自定义验证阶段 conversion: 50.0%').length).toBeGreaterThan(0)
    view.unmount()

    render(<LanguageProvider><GrowthFunnel stages={stages} compare /></LanguageProvider>)
    fireEvent.focus(screen.getByText('发现').parentElement!)
    await waitFor(() => expect(screen.getAllByText('时间窗口内新建的 Lead').length).toBeGreaterThan(0))
    expect(screen.queryByText('Discovered')).toBeNull()
  })
})
