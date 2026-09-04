// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SearchPlan } from '@aivoya/contracts'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { BrowserPane } from './BrowserPane.js'
import { useBrowserBounds } from './use-browser-bounds.js'

vi.mock('./use-browser-bounds.js', () => ({ useBrowserBounds: vi.fn() }))
vi.mock('../results/ResultsTray.js', () => ({ ResultsTray: () => <div /> }))
vi.mock('../results/LiveResults.js', () => ({
  LiveResults: ({ collapsed, onCollapsedChange }: { collapsed: boolean; onCollapsedChange: (value: boolean) => void }) => <button
    type="button"
    aria-label={collapsed ? '展开实时采集结果' : '收起实时采集结果'}
    onClick={() => onCollapsedChange(!collapsed)}
  />,
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const basePlan: SearchPlan = {
  id: '10000000-0000-4000-8000-000000000001', originalInput: 'fasteners', translatedIntent: 'fasteners', companyRoles: ['distributor'], exclusions: [], location: { mode: 'global' }, targetCount: 20, images: [],
  tasks: [{ id: '10000000-0000-4000-8000-000000000002', surface: 'google_lens', englishQuery: 'fasteners', resultLimit: 20, imageAssetIds: [], enabled: true, status: 'draft' }],
}

function automation(status: 'running' | 'paused' | 'failed' = 'running', activePlanId?: string) {
  return {
    status, uniqueCandidateCount: 0, userControlled: false, cancelled: false,
    phase: status === 'failed' ? 'done' : 'searching', enrich: { done: 0, total: 0 },
    ...(activePlanId ? { activePlanId } : {}),
    ...(status === 'failed' ? { reason: "NAVIGATION_FAILED after 3 attempts: ERR_FAILED (-2) loading Google" } : {}),
  }
}

function bridge(status: 'running' | 'paused' | 'failed' = 'running', activePlanId?: string): AivoyaDesktopBridge {
  return {
    browser: {
      state: async () => ({
        automation: automation(status, activePlanId),
        browser: { attached: true, url: 'https://www.google.com/maps/search/old', title: 'Old Maps', loading: false },
      }),
      setBounds: async () => undefined,
    },
  } as unknown as AivoyaDesktopBridge
}

describe('BrowserPane visibility labels', () => {
  it('labels a no-upload google_lens task as Google 图片', async () => {
    render(<BrowserPane bridge={bridge()} plan={basePlan} />)
    expect(screen.getByRole('tab', { name: /Google 图片/ })).toBeTruthy()
    await waitFor(() => expect(vi.mocked(useBrowserBounds)).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), true, basePlan.id,
    ))
  })

  it('keeps Google Lens label for the explicit legacy upload path', () => {
    render(<BrowserPane bridge={bridge()} plan={{ ...basePlan, tasks: [{ ...basePlan.tasks[0]!, imageAssetIds: ['10000000-0000-4000-8000-000000000003'] }] }} />)
    expect(screen.getByRole('tab', { name: /Google Lens/ })).toBeTruthy()
  })

  it('distinguishes visible search from background website enrichment before a plan starts', () => {
    render(<BrowserPane bridge={bridge()} />)
    expect(screen.getByText(/右侧可见浏览器执行搜索/)).toBeTruthy()
    expect(screen.getByText(/官网会在后台富化/)).toBeTruthy()
  })

  it('collapses and expands the entire live-results grid track', async () => {
    const { container } = render(<BrowserPane bridge={bridge()} plan={basePlan} />)
    const body = container.querySelector('.workspace-body')!
    expect(body.classList.contains('live-results-collapsed')).toBe(false)

    await userEvent.setup().click(screen.getByRole('button', { name: '收起实时采集结果' }))
    expect(body.classList.contains('live-results-collapsed')).toBe(true)
    await userEvent.setup().click(screen.getByRole('button', { name: '展开实时采集结果' }))
    expect(body.classList.contains('live-results-collapsed')).toBe(false)
  })

  it("does not apply another plan's automation state to the visible browser pane", async () => {
    render(<BrowserPane bridge={bridge('failed', '10000000-0000-4000-8000-000000000099')} plan={basePlan} />)

    await waitFor(() => expect(screen.queryByText('无法打开搜索页面')).toBeNull())
    expect(screen.queryByText(/Google 页面加载失败/u)).toBeNull()
  })

  it('shows a recovered paused task with continue guidance', async () => {
    render(<BrowserPane bridge={bridge('paused', basePlan.id)} plan={basePlan} />)

    expect(await screen.findByText('自动采集已暂停，点击继续后从当前计划恢复')).toBeTruthy()
    expect(screen.getByRole('button', { name: '继续' })).toBeTruthy()
  })

  it('shows a failed task as an error and disables the stale native browser view', async () => {
    render(<BrowserPane bridge={bridge('failed')} plan={basePlan} />)

    expect(await screen.findByText('无法打开搜索页面')).toBeTruthy()
    expect(screen.getAllByRole('alert').some((node) => node.textContent?.includes('Google 页面加载失败'))).toBe(true)
    expect(screen.queryByText(/采集已结束，共 0 家/u)).toBeNull()
    await waitFor(() => expect(vi.mocked(useBrowserBounds).mock.calls.at(-1)?.[2]).toBe(false))
  })
})
