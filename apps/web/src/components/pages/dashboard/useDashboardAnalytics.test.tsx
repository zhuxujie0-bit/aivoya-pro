// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LanguageProvider, useLanguage } from '@/i18n/LanguageProvider'
import { getDashboardAnalytics } from '@/lib/dashboard-analytics/client'
import { handleDashboardAnalyticsRequest, type DashboardAnalyticsContext } from '@/server/dashboard-analytics-api'
import { useDashboardAnalytics } from './useDashboardAnalytics'

function failingContext(): DashboardAnalyticsContext {
  const unavailable = { findMany: async () => { throw new Error('private database detail') } }
  return {
    prisma: {
      lead: unavailable,
      verificationResult: unavailable,
      sendJob: unavailable,
      interactionEvent: unavailable,
      conversation: unavailable,
      message: unavailable,
      deal: unavailable,
      campaign: unavailable,
      company: unavailable,
    } as unknown as DashboardAnalyticsContext['prisma'],
    actorResolver: { resolve: async () => ({ tenantId: 'tenant-a', userId: 'user-a', role: 'sales' }) },
  }
}

function mountAnalytics() {
  return renderHook(() => ({
    ...useDashboardAnalytics('30d'),
    setLocale: useLanguage().setLocale,
  }), { wrapper: LanguageProvider })
}

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('aivoya_locale', 'en')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('dashboard analytics failure copy', () => {
  it('adds stable provenance without changing the API failure status or original message', async () => {
    const response = await handleDashboardAnalyticsRequest(
      new Request('http://localhost/api/v1/dashboard/analytics?range=30d'),
      failingContext(),
    )

    expect(response.status).toBe(500)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toEqual({
      ok: false,
      error: {
        code: 'dashboard_analytics_unavailable',
        message: '仪表盘数据暂时不可用，请稍后重试。',
      },
    })
  })

  it('translates the real API failure through the client and hook without refetching on locale changes', async () => {
    const context = failingContext()
    const fetcher = vi.fn(async () => handleDashboardAnalyticsRequest(
      new Request('http://localhost/api/v1/dashboard/analytics?range=30d'),
      context,
    ))
    vi.stubGlobal('fetch', fetcher)
    const { result } = mountAnalytics()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).toBe('Dashboard data is temporarily unavailable. Please try again later.')
    expect(result.current.analytics).toBeNull()

    act(() => result.current.setLocale('zh'))
    expect(result.current.error).toBe('仪表盘数据暂时不可用，请稍后重试。')
    act(() => result.current.setLocale('en'))
    expect(result.current.error).toBe('Dashboard data is temporarily unavailable. Please try again later.')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it.each([
    { error: { message: '仪表盘数据暂时不可用，请稍后重试。' }, expected: '仪表盘数据暂时不可用，请稍后重试。' },
    { error: { message: '仪表盘数据加载失败。' }, expected: '仪表盘数据加载失败。' },
    { error: { message: '客户的原始内容' }, expected: '客户的原始内容' },
    { error: { code: 'constructor', message: '保持原文' }, expected: '保持原文' },
    { error: { code: 'dashboard_analytics_unavailable', message: '' }, expected: '' },
    { error: { message: '' }, expected: '' },
  ])('preserves untagged/unknown/empty source error $error', async ({ error, expected }) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: false, error }, { status: 500 })))
    const { result } = mountAnalytics()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).toBe(expected)
    act(() => result.current.setLocale('zh'))
    expect(result.current.error).toBe(expected)
  })

  it.each([
    { name: 'missing API message', fetcher: async () => Response.json({ ok: false }, { status: 500 }) },
    { name: 'null API message', fetcher: async () => Response.json({ ok: false, error: { message: null } }, { status: 500 }) },
    { name: 'network failure', fetcher: async () => { throw new TypeError('Failed to fetch') } },
    { name: 'non-Error rejection', fetcher: async () => { throw 'connection failed' } },
    { name: 'invalid response JSON', fetcher: async () => new Response('upstream unavailable', { status: 502 }) },
  ])('translates the local fallback for $name', async ({ fetcher }) => {
    vi.stubGlobal('fetch', vi.fn(fetcher))
    const { result } = mountAnalytics()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).toBe('Dashboard data could not be loaded.')
    act(() => result.current.setLocale('zh'))
    expect(result.current.error).toBe('仪表盘数据加载失败。')
  })

  it('uses the current locale when a request resolves after a language change', async () => {
    let resolveResponse!: (response: Response) => void
    const response = new Promise<Response>((resolve) => { resolveResponse = resolve })
    const fetcher = vi.fn(() => response)
    vi.stubGlobal('fetch', fetcher)
    const { result } = mountAnalytics()

    act(() => result.current.setLocale('zh'))
    await act(async () => resolveResponse(Response.json({
      ok: false,
      error: { code: 'dashboard_analytics_unavailable', message: '仪表盘数据暂时不可用，请稍后重试。' },
    }, { status: 500 })))

    expect(result.current.error).toBe('仪表盘数据暂时不可用，请稍后重试。')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('preserves request cancellation instead of rendering a failure', async () => {
    const abort = new DOMException('Cancelled', 'AbortError')
    vi.stubGlobal('fetch', vi.fn(async () => { throw abort }))
    await expect(getDashboardAnalytics('30d')).rejects.toBe(abort)
  })
})
