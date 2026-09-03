// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/campaigns/client', () => ({
  listCampaigns: vi.fn().mockResolvedValue({ ok: true, campaigns: [] }),
}))

import Analytics from './Analytics'

beforeEach(() => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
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
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Analytics page — Winston P-04 demo-data labeling', () => {
  it('marks every module without a real backend with the shared 「演示数据」 badge', () => {
    render(<MemoryRouter><Analytics /></MemoryRouter>)

    // 趋势/漏斗/阶段洞察/渠道对比/归因流/价值点排行/市场热力/A-B 榜/数据回流卡，共 9 处。
    const badges = screen.getAllByText('演示数据')
    expect(badges.length).toBeGreaterThanOrEqual(9)
  })

  it('disables the PDF export button instead of showing a fake success toast', () => {
    render(<MemoryRouter><Analytics /></MemoryRouter>)

    const exportButton = screen.getByRole('button', { name: /导出报告（PDF）/ }) as HTMLButtonElement
    expect(exportButton.disabled).toBe(true)
  })
})
