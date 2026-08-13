// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { IntegrationsSection } from './IntegrationsSection'

vi.mock('framer-motion', async () => {
  const React = await import('react')
  const Motion = new Proxy({}, {
    get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ['initial', 'animate', 'exit', 'transition', 'whileInView', 'viewport', 'layout']) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  })
  return { motion: Motion }
})

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

beforeEach(() => vi.stubEnv('VITE_API_BASE_URL', ''))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('IntegrationsSection', () => {
  it('loads persisted WhatsApp account state on mount before its dialog is opened', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path === '/api/v1/channel-accounts' && init?.method === 'GET') return json({ ok: true, connections: [] })
      if (path === '/api/v1/linkedin/status' && init?.method === 'GET') return json({ ok: true, status: { configured: false, health: 'not_configured' } })
      if (path === '/api/v1/whatsapp/accounts' && init?.method === 'GET') return json({ ok: true, accounts: [account()] })
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal('fetch', fetch)

    render(<IntegrationsSection />)

    await screen.findByText('真实 WhatsApp 商务账号')
    expect(screen.queryByText('Sales WhatsApp · connected · 今日 4/100')).not.toBeNull()
  })
})

function account() {
  return {
    id: 'account-1', ownerUserId: 'sales-1', phoneNumber: '+447700900123', displayName: 'Sales WhatsApp', status: 'connected', dailyLimit: 100, sentToday: 4,
    lastConnectedAt: '2026-07-29T09:00:00.000Z', lastDisconnectedAt: null, lastActivityAt: '2026-07-29T09:10:00.000Z', createdAt: '2026-07-01T09:00:00.000Z', updatedAt: '2026-07-29T09:10:00.000Z', reconnectAllowedAt: null, error: null,
  }
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
}
