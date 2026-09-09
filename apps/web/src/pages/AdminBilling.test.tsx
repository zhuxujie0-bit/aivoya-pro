// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '@/i18n/LanguageProvider'
import { LanguageToggle } from '@/i18n/LanguageToggle'
import AdminBilling from './AdminBilling'

beforeEach(() => localStorage.setItem('aivoya_locale', 'zh'))
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('operator subscription labels', () => {
  it.each([
    ['enterprise', '企业版', '企业版', 'Enterprise'],
    ['custom-plan', '企业版', '企业版', '企业版'],
    [null, null, '无套餐', 'No plan'],
  ])('localizes the %s plan badge by identity while preserving company names', async (planKey, planName, chineseLabel, englishLabel) => {
    const fetcher = vi.fn<typeof fetch>(async (input) => new Response(JSON.stringify(
      String(input).endsWith('/admin/tenants')
        ? { tenants: [{ tenantId: 'tenant-1', slug: 'test-company', name: '测试公司', status: 'ACTIVE', planKey, planName, subscriptionEndsAt: null, buckets: [] }] }
        : { intents: [] },
    ), { headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetcher)
    render(<LanguageProvider><LanguageToggle /><AdminBilling /></LanguageProvider>)
    expect(await screen.findByText(chineseLabel!)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(screen.getByText(englishLabel!)).toBeTruthy()
    expect(screen.getByText('测试公司')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Chinese' }))
    expect(screen.getByText(chineseLabel!)).toBeTruthy()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
