// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { BillingSection } from './BillingSection'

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
})

describe('BillingSection', () => {
  it('renders quota values from /api/v1/me and does not use the former static values', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      entitlements: [
        { key: 'product.parse', kind: 'QUOTA', enabled: true, limit: '37', used: '11', reserved: '2' },
      ],
    }), { headers: { 'Content-Type': 'application/json' } })))

    render(<BillingSection />)

    expect(await screen.findByText('产品资料解析额度')).toBeTruthy()
    expect(screen.getByText('11 / 37')).toBeTruthy()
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
})
