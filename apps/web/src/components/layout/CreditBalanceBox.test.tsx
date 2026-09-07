// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import { CreditBalanceBox } from './CreditBalanceBox'

vi.mock('@/lib/team/session', () => ({
  getSession: () => null,
  isAdminSession: () => true,
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('CreditBalanceBox', () => {
  it('renders the tenant usage aggregate rather than a provider balance', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      credits: {
        importyeti: { kind: 'usage', unit: 'credits', used: 2.5, updatedAt: '2026-09-15T00:00:00.000Z' },
        outscraper: { kind: 'usage', unit: 'credits', used: 1, updatedAt: '2026-09-15T00:00:00.000Z' },
        apollo: { kind: 'usage', unit: 'credits', used: 3, updatedAt: '2026-09-15T00:00:00.000Z' },
        openai: { kind: 'usage', unit: 'credits', used: 0, updatedAt: '2026-09-15T00:00:00.000Z' },
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })))

    render(<CreditBalanceBox />)

    expect(await screen.findByText('2.5')).toBeTruthy()
    expect(screen.getByText('额度用量')).toBeTruthy()
    expect(screen.getAllByTitle('本租户已用配额')).toHaveLength(4)
    expect(document.body.textContent).not.toContain('积分余额')
  })

  it('不把供应商名字显示给用户', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      credits: {
        importyeti: { kind: 'usage', unit: 'credits', used: 2.5, updatedAt: '2026-09-15T00:00:00.000Z' },
        outscraper: { kind: 'usage', unit: 'credits', used: 1, updatedAt: '2026-09-15T00:00:00.000Z' },
        apollo: { kind: 'usage', unit: 'credits', used: 3, updatedAt: '2026-09-15T00:00:00.000Z' },
        openai: { kind: 'usage', unit: 'credits', used: 0, updatedAt: '2026-09-15T00:00:00.000Z' },
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })))

    render(<CreditBalanceBox />)
    await screen.findByText('2.5')

    // openai 这一条曾经直接把「OpenAI」摆在侧边栏上，另外三条却都做了文案映射——
    // 漏的那一条没有任何测试看着，所以一路到了生产。这条断言看住全部四个 key。
    const text = document.body.textContent ?? ''
    for (const providerName of ['OpenAI', 'openai', 'importyeti', 'outscraper', 'apollo']) {
      expect(text.toLowerCase()).not.toContain(providerName.toLowerCase())
    }
  })
})
