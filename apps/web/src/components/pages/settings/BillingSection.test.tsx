// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { BillingSection } from './BillingSection'
import { CreditPurchaseDialog } from './CreditPurchaseDialog'
import { PACKS } from '@aivoya/contracts/pricing/catalog'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

vi.mock('framer-motion', async () => {
  const React = await import('react')
  const Motion = new Proxy({}, {
    get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ['initial', 'animate', 'exit', 'transition', 'whileInView', 'viewport']) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  })
  return { motion: Motion }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('BillingSection', () => {
  it('renders quota values from /api/v1/me and does not use the former static values', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      entitlements: [
        { key: 'lead.search', kind: 'QUOTA', enabled: true, limit: '37', used: '11', reserved: '2' },
      ],
    }), { headers: { 'Content-Type': 'application/json' } })))

    render(<BillingSection />)

    expect(await screen.findByText('海外买家搜索')).toBeTruthy()
    expect(screen.getByText(/11\s*\/\s*37/)).toBeTruthy()
    expect(screen.getByText('已预留 2')).toBeTruthy()
    expect(screen.queryByText('18,420 / 30,000')).toBeNull()
  })

  it('shows an empty billing state when /api/v1/me has no active quota', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ entitlements: [] }), {
      headers: { 'Content-Type': 'application/json' },
    })))

    render(<BillingSection />)

    expect(await screen.findAllByText('暂无账单数据')).not.toHaveLength(0)
    expect(screen.queryByText('0 / 0')).toBeNull()
  })

  it('renders plan and contract fields from /api/v1/me, and hides contact without email', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      tenant: { accountManagerName: '张经理', accountManagerEmail: null },
      subscription: { planName: '专业版', endsAt: null },
      entitlements: [],
    }), { headers: { 'Content-Type': 'application/json' } })))

    render(<BillingSection />)

    expect(await screen.findByText('专业版')).toBeTruthy()
    expect(screen.getByText('长期有效')).toBeTruthy()
    expect(screen.getByText('张经理')).toBeTruthy()
    expect(screen.queryByText('联系客户经理')).toBeNull()
  })

  it('submits a real billing intent and closes only after the API accepts it', async () => {
    const onClose = vi.fn()
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('/api/v1/me/billing-intent')
      expect(init?.method).toBe('POST')
      expect(JSON.parse(String(init?.body))).toEqual({ kind: 'topup', packId: PACKS[0].id, quantity: 1 })
      return new Response(null, { status: 201 })
    })
    vi.stubGlobal('fetch', fetch)
    render(<CreditPurchaseDialog pack={PACKS[0]} onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: '确认购买' }))

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(toast.success).toHaveBeenCalled()
  })

  it('keeps the dialog open and reports an API failure without claiming payment completed', async () => {
    const onClose = vi.fn()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })))
    render(<CreditPurchaseDialog pack={PACKS[0]} onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: '确认购买' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps billing summary and avatar quota content shrinkable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      entitlements: [{ key: 'digital_human.avatars', kind: 'QUOTA', enabled: true, limit: '2', used: '1', reserved: '0' }],
    }), { headers: { 'Content-Type': 'application/json' } })))

    render(<BillingSection />)

    const summary = screen.getByText('账单与额度').closest('div.rounded-xl')
    expect(summary?.classList.contains('min-w-0')).toBe(true)
    const avatar = (await screen.findAllByText('数字人形象'))[1]
    expect(avatar.closest('div.flex.items-center.gap-3')?.classList.contains('flex-wrap')).toBe(true)
  })
})
