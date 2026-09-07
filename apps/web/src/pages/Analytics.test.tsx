// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/campaigns/client', () => ({
  listCampaigns: vi.fn().mockResolvedValue({ ok: true, campaigns: [] }),
}))

vi.mock('@/lib/analytics/client', () => ({
  getAnalytics: vi.fn(),
  formatAnalyticsNumber: (value: number) => value.toLocaleString('en-US'),
  formatAnalyticsTimestamp: (value: string) => value,
}))

import { getAnalytics } from '@/lib/analytics/client'
import Analytics from './Analytics'

const zeroAnalytics = {
  ok: true as const,
  range: '30d' as const,
  lastUpdatedAt: '2026-09-06T02:00:00.000Z',
  funnel: ['discovered', 'verified', 'reached', 'opened', 'replied', 'inquiry', 'deal'].map((key, index) => ({ key, label: key, value: 0, rateFromPrev: null, deltaPt: null, definition: key, index })),
  previousFunnel: ['discovered', 'verified', 'reached', 'opened', 'replied', 'inquiry', 'deal'].map((key) => ({ key, value: 0 })),
  channels: ['email', 'linkedin', 'whatsapp'].map((key) => ({ key, name: key, color: '#265947', reached: 0, opened: 0, replied: 0, inquiry: 0, openRate: null, replyRate: null, inquiryRate: null, firstResponseMinutes: null, costPerInquiry: null })),
  markets: [],
  trend: [],
  loop: { eventCount: 0, replyRate: null, previousReplyRate: null },
}

beforeEach(() => {
  vi.mocked(getAnalytics).mockResolvedValue({ ok: true, analytics: zeroAnalytics })
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({ matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Analytics page — database-backed states', () => {
  it('renders zero values and empty states for an empty tenant without mock numbers', async () => {
    render(<MemoryRouter><Analytics /></MemoryRouter>)

    await waitFor(() => expect(screen.getAllByText('0').length).toBeGreaterThan(0))
    expect(screen.queryByText('12,847')).toBeNull()
    expect(screen.queryByText('演示数据')).toBeNull()
  })

  it('shows unavailable state on API failure and never falls back to demo numbers', async () => {
    vi.mocked(getAnalytics).mockResolvedValue({ ok: false, message: '数据暂不可用，请稍后重试。' })
    render(<MemoryRouter><Analytics /></MemoryRouter>)

    expect((await screen.findAllByText('数据暂不可用')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('数据暂不可用').length).toBeGreaterThan(1)
    expect(screen.queryByText('12,847')).toBeNull()
  })

  it('labels modules without a schema source as 尚无数据来源', async () => {
    render(<MemoryRouter><Analytics /></MemoryRouter>)

    await screen.findAllByText('尚无数据来源')
    expect(screen.getAllByText('尚无数据来源').length).toBeGreaterThanOrEqual(3)
    expect(screen.queryByText('IATF16949 体系认证')).toBeNull()
  })

  it('keeps the PDF export disabled', async () => {
    render(<MemoryRouter><Analytics /></MemoryRouter>)
    await screen.findAllByText('尚无数据来源')
    const exportButton = screen.getByRole('button', { name: /导出报告（PDF）/ }) as HTMLButtonElement
    expect(exportButton.disabled).toBe(true)
  })
})
