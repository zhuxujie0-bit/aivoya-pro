// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { WhatsAppConnectionDialog } from './WhatsAppConnectionDialog'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

beforeEach(() => vi.stubEnv('VITE_API_BASE_URL', ''))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('WhatsAppConnectionDialog', () => {
  it('polls persisted accounts, displays the available QR code, and sends lifecycle actions to the account API', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path === '/api/v1/whatsapp/accounts' && init?.method === 'GET') return json({ ok: true, accounts: [account()] })
      if (path === '/api/v1/whatsapp/accounts/account-1/status' && init?.method === 'GET') return json({ ok: true, status: status() })
      if (path === '/api/v1/whatsapp/accounts/account-1/reconnect' && init?.method === 'POST') return json({ ok: true, account: account(), operation: { status: 'pending' } })
      if (path === '/api/v1/whatsapp/accounts/account-1/stop' && init?.method === 'POST') return json({ ok: true, account: account(), operation: { status: 'pending' } })
      if (path === '/api/v1/whatsapp/accounts/account-1' && init?.method === 'DELETE') return json({ ok: true, account: account(), operation: { status: 'pending' } })
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal('fetch', fetch)

    render(<WhatsAppConnectionDialog open onOpenChange={() => undefined} />)

    await screen.findByText('Sales WhatsApp')
    expect(screen.getByRole('img', { name: 'WhatsApp 登录二维码' }).getAttribute('src')).toBe('data:image/png;base64,cXI=')
    expect(screen.queryByText('已连接')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '重新连接' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/v1/whatsapp/accounts/account-1/reconnect', expect.objectContaining({ method: 'POST' })))
    await waitFor(() => expect((screen.getByRole('button', { name: '删除账号' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: '删除账号' }))
    expect(fetch.mock.calls.some(([path, init]) => path === '/api/v1/whatsapp/accounts/account-1' && (init as RequestInit).method === 'DELETE')).toBe(false)
    expect(screen.queryByText('删除 WhatsApp 账号？')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(fetch.mock.calls.some(([path, init]) => path === '/api/v1/whatsapp/accounts/account-1' && (init as RequestInit).method === 'DELETE')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '删除账号' }))
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/v1/whatsapp/accounts/account-1', expect.objectContaining({ method: 'DELETE' })))
  })

  it('prevents conflicting lifecycle actions while one account action is in flight', async () => {
    const reconnect = deferred<Response>()
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path === '/api/v1/whatsapp/accounts' && init?.method === 'GET') return json({ ok: true, accounts: [account()] })
      if (path === '/api/v1/whatsapp/accounts/account-1/status' && init?.method === 'GET') return json({ ok: true, status: status() })
      if (path === '/api/v1/whatsapp/accounts/account-1/reconnect' && init?.method === 'POST') return reconnect.promise
      if (path === '/api/v1/whatsapp/accounts/account-1/stop' && init?.method === 'POST') return json({ ok: true, account: account(), operation: { status: 'pending' } })
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal('fetch', fetch)

    render(<WhatsAppConnectionDialog open onOpenChange={() => undefined} />)

    await screen.findByText('Sales WhatsApp')
    fireEvent.click(screen.getByRole('button', { name: '重新连接' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/v1/whatsapp/accounts/account-1/reconnect', expect.objectContaining({ method: 'POST' })))
    expect((screen.getByRole('button', { name: '断开连接' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '删除账号' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '断开连接' }))
    expect(fetch.mock.calls.some(([path, init]) => path === '/api/v1/whatsapp/accounts/account-1/stop' && (init as RequestInit).method === 'POST')).toBe(false)

    reconnect.resolve(json({ ok: true, account: account(), operation: { status: 'pending' } }))
    await waitFor(() => expect((screen.getByRole('button', { name: '断开连接' }) as HTMLButtonElement).disabled).toBe(false))
  })

  it('disables only the affected account connection action while its cooldown is in the future', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-31T08:00:00.000Z'))
    const cooling = account({ id: 'cooling', displayName: 'Cooling WhatsApp', status: 'stopped', reconnectAllowedAt: '2026-07-31T08:04:00.000Z' })
    const ready = account({ id: 'ready', displayName: 'Ready WhatsApp', status: 'stopped', reconnectAllowedAt: '2026-07-31T08:00:00.000Z' })
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path === '/api/v1/whatsapp/accounts' && init?.method === 'GET') return json({ ok: true, accounts: [cooling, ready] })
      if (path === '/api/v1/whatsapp/accounts/cooling/status' && init?.method === 'GET') return json({ ok: true, status: status({ accountId: 'cooling', displayName: 'Cooling WhatsApp', status: 'stopped', reconnectAllowedAt: '2026-07-31T08:04:00.000Z', connectionCode: null }) })
      if (path === '/api/v1/whatsapp/accounts/ready/status' && init?.method === 'GET') return json({ ok: true, status: status({ accountId: 'ready', displayName: 'Ready WhatsApp', status: 'stopped', reconnectAllowedAt: '2026-07-31T08:00:00.000Z', connectionCode: null }) })
      if (path === '/api/v1/whatsapp/accounts/ready/connect' && init?.method === 'POST') return json({ ok: true, account: ready, operation: { status: 'pending' } })
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal('fetch', fetch)

    render(<WhatsAppConnectionDialog open onOpenChange={() => undefined} />)

    const coolingCard = (await screen.findByText('Cooling WhatsApp')).closest('.rounded-lg') as HTMLElement
    const readyCard = screen.getByText('Ready WhatsApp').closest('.rounded-lg') as HTMLElement
    expect((within(coolingCard).getByRole('button', { name: '连接' }) as HTMLButtonElement).disabled).toBe(true)
    expect((within(coolingCard).getByRole('button', { name: '删除账号' }) as HTMLButtonElement).disabled).toBe(false)
    expect((within(readyCard).getByRole('button', { name: '连接' }) as HTMLButtonElement).disabled).toBe(false)

    fireEvent.click(within(readyCard).getByRole('button', { name: '连接' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/v1/whatsapp/accounts/ready/connect', expect.objectContaining({ method: 'POST' })))
    expect(fetch.mock.calls.some(([path]) => path === '/api/v1/whatsapp/accounts/cooling/connect')).toBe(false)
  })

  it('uses the existing toast and disables reconnect after a cooldown conflict', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-31T08:00:00.000Z'))
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path === '/api/v1/whatsapp/accounts' && init?.method === 'GET') return json({ ok: true, accounts: [account()] })
      if (path === '/api/v1/whatsapp/accounts/account-1/status' && init?.method === 'GET') return json({ ok: true, status: status() })
      if (path === '/api/v1/whatsapp/accounts/account-1/reconnect' && init?.method === 'POST') {
        return new Response(JSON.stringify({
          ok: false,
          error: {
            code: 'authentication_cooldown',
            message: 'provider secret',
            reconnectAllowedAt: '2026-07-31T08:04:00.000Z',
          },
        }), { status: 409, headers: { 'Content-Type': 'application/json' } })
      }
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal('fetch', fetch)

    render(<WhatsAppConnectionDialog open onOpenChange={() => undefined} />)

    await screen.findByText('Sales WhatsApp')
    fireEvent.click(screen.getByRole('button', { name: '重新连接' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('WhatsApp 操作未完成', {
      description: 'WhatsApp 身份验证暂时暂停，请稍后重试。',
    }))
    await waitFor(() => expect((screen.getByRole('button', { name: '重新连接' }) as HTMLButtonElement).disabled).toBe(true))
    expect((screen.getByRole('button', { name: '断开连接' }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: '删除账号' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('keeps a raced cooldown when an older poll resolves afterward', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-31T08:00:00.000Z'))
    const staleAccounts = deferred<Response>()
    let accountPolls = 0
    let statusPolls = 0
    let poll = () => undefined
    vi.spyOn(window, 'setInterval').mockImplementation((handler, timeout) => {
      if (timeout === 5_000) poll = () => { if (typeof handler === 'function') handler() }
      return {} as ReturnType<typeof window.setInterval>
    })
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path === '/api/v1/whatsapp/accounts' && init?.method === 'GET') {
        accountPolls += 1
        return accountPolls === 1 ? json({ ok: true, accounts: [account()] }) : staleAccounts.promise
      }
      if (path === '/api/v1/whatsapp/accounts/account-1/status' && init?.method === 'GET') {
        statusPolls += 1
        return json({ ok: true, status: status({ reconnectAllowedAt: null }) })
      }
      if (path === '/api/v1/whatsapp/accounts/account-1/reconnect' && init?.method === 'POST') {
        return new Response(JSON.stringify({
          ok: false,
          error: {
            code: 'authentication_cooldown',
            reconnectAllowedAt: '2026-07-31T08:04:00.000Z',
          },
        }), { status: 409, headers: { 'Content-Type': 'application/json' } })
      }
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal('fetch', fetch)

    render(<WhatsAppConnectionDialog open onOpenChange={() => undefined} />)

    await screen.findByText('Sales WhatsApp')
    act(() => poll())
    await waitFor(() => expect(accountPolls).toBe(2))
    fireEvent.click(screen.getByRole('button', { name: '重新连接' }))
    await waitFor(() => expect((screen.getByRole('button', { name: '重新连接' }) as HTMLButtonElement).disabled).toBe(true))

    await act(async () => {
      staleAccounts.resolve(json({ ok: true, accounts: [account({ reconnectAllowedAt: null })] }))
      await settlePromises()
    })
    await waitFor(() => expect(statusPolls).toBe(2))

    expect((screen.getByRole('button', { name: '重新连接' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('reenables a cooled connection action at its local deadline without leaking timers', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(new Date('2026-07-31T08:00:00.000Z'))
    vi.spyOn(window, 'setInterval').mockImplementation(() => ({} as ReturnType<typeof window.setInterval>))
    const setTimeout = vi.spyOn(window, 'setTimeout')
    const clearTimeout = vi.spyOn(window, 'clearTimeout')
    const reconnectAllowedAt = '2026-07-31T08:00:01.000Z'
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path === '/api/v1/whatsapp/accounts' && init?.method === 'GET') {
        return json({ ok: true, accounts: [account({ reconnectAllowedAt })] })
      }
      if (path === '/api/v1/whatsapp/accounts/account-1/status' && init?.method === 'GET') {
        return json({ ok: true, status: status({ reconnectAllowedAt }) })
      }
      throw new Error(`Unexpected request: ${path}`)
    }))

    const view = render(<WhatsAppConnectionDialog open onOpenChange={() => undefined} />)
    await act(settlePromises)

    expect((screen.getByRole('button', { name: '重新连接' }) as HTMLButtonElement).disabled).toBe(true)
    act(() => vi.advanceTimersByTime(999))
    expect((screen.getByRole('button', { name: '重新连接' }) as HTMLButtonElement).disabled).toBe(true)
    act(() => vi.advanceTimersByTime(1))
    expect((screen.getByRole('button', { name: '重新连接' }) as HTMLButtonElement).disabled).toBe(false)

    const cooldownTimerIndex = setTimeout.mock.calls.findIndex(([, delay]) => delay === 1_000)
    expect(cooldownTimerIndex).toBeGreaterThanOrEqual(0)
    const cooldownTimer = setTimeout.mock.results[cooldownTimerIndex]?.value
    view.unmount()
    expect(clearTimeout).toHaveBeenCalledWith(cooldownTimer)
  })
})

function account(overrides: Record<string, unknown> = {}) {
  return {
    id: 'account-1', ownerUserId: 'sales-1', phoneNumber: '+447700900123', displayName: 'Sales WhatsApp', status: 'connected', dailyLimit: 100, sentToday: 4,
    lastConnectedAt: '2026-07-29T09:00:00.000Z', lastDisconnectedAt: null, lastActivityAt: '2026-07-29T09:10:00.000Z', createdAt: '2026-07-01T09:00:00.000Z', updatedAt: '2026-07-29T09:10:00.000Z', reconnectAllowedAt: null, error: null,
    ...overrides,
  }
}

function status(overrides: Record<string, unknown> = {}) {
  return {
    accountId: 'account-1', status: 'connected', phoneNumber: '+447700900123', displayName: 'Sales WhatsApp', ownerUserId: 'sales-1',
    lastConnectedAt: '2026-07-29T09:00:00.000Z', lastDisconnectedAt: null, lastActivityAt: '2026-07-29T09:10:00.000Z', createdAt: '2026-07-01T09:00:00.000Z', updatedAt: '2026-07-29T09:10:00.000Z', reconnectAllowedAt: null, error: null,
    connectionCode: { type: 'qr', value: 'data:image/png;base64,cXI=', createdAt: '2026-07-29T09:00:00.000Z', expiresAt: '2026-07-29T09:10:00.000Z' },
    ...overrides,
  }
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((nextResolve) => { resolve = nextResolve })
  return { promise, resolve }
}

async function settlePromises() {
  for (let index = 0; index < 10; index += 1) await Promise.resolve()
}
