// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TeamSection } from './TeamSection'
import { setSession, type WorkspaceSession } from '@/lib/team/session'

const ADMIN_SESSION: WorkspaceSession = {
  userId: '10000000-0000-4000-8000-000000000001',
  email: 'workspace-admin@aivoya.syzqai.com',
  displayName: 'Aivoya Workspace Admin',
  role: 'admin',
  functions: [],
  authMethod: 'password',
}

const MEMBER_SESSION: WorkspaceSession = {
  userId: '10000000-0000-4000-8000-000000000002',
  email: 'launch-001@aivoya.syzqai.com',
  displayName: 'Aivoya 特邀先享 · LP-001',
  role: 'member',
  functions: ['leads'],
  authMethod: 'password',
}

function memberRow(overrides: Record<string, unknown> = {}) {
  return {
    membershipId: '20000000-0000-4000-8000-000000000001',
    userId: '30000000-0000-4000-8000-000000000001',
    email: 'sales-anna@aivoya.test',
    displayName: 'Anna Sales',
    status: 'ACTIVE',
    isAdmin: false,
    functions: ['leads', 'inbox'],
    isSelf: false,
    joinedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  }
}

function stubFetch(handler: (path: string) => { ok: boolean; status?: number; body: unknown }) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const path = typeof input === 'string' ? input : input.toString()
    const result = handler(path)
    return {
      ok: result.ok,
      status: result.status ?? (result.ok ? 200 : 400),
      json: async () => result.body,
    } as Response
  }))
}

beforeEach(() => {
  const values = new Map<string, string>()
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      clear: () => values.clear(),
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => values.delete(key),
      setItem: (key: string, value: string) => values.set(key, value),
    },
  })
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

describe('TeamSection read-only fallback', () => {
  it('falls back to the current admin card when member listing is forbidden', async () => {
    setSession(ADMIN_SESSION)
    stubFetch(() => ({ ok: false, status: 403, body: { code: 'FORBIDDEN' } }))
    render(<TeamSection />)

    expect(await screen.findByText('Aivoya Workspace Admin')).toBeTruthy()
    expect(screen.getByText('workspace-admin@aivoya.syzqai.com')).toBeTruthy()
    expect(screen.getByText('管理员')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '新增账号' })).toBeNull()
  })

  it('shows a signed-in member without any management actions', async () => {
    setSession(MEMBER_SESSION)
    stubFetch(() => ({ ok: false, status: 403, body: { code: 'FORBIDDEN' } }))
    render(<TeamSection />)

    expect(await screen.findByText('Aivoya 特邀先享 · LP-001')).toBeTruthy()
    expect(screen.getByText('成员')).toBeTruthy()
    expect(screen.queryByText('管理员')).toBeNull()
    expect(screen.queryByRole('button', { name: '新增账号' })).toBeNull()
  })
})

describe('TeamSection management view', () => {
  it('renders the member roster and the create action for admins', async () => {
    setSession(ADMIN_SESSION)
    stubFetch((path) => {
      if (path.endsWith('/api/v1/members')) {
        return { ok: true, body: { members: [memberRow(), memberRow({
          membershipId: '20000000-0000-4000-8000-000000000002',
          userId: '30000000-0000-4000-8000-000000000002',
          email: 'admin-self@aivoya.test',
          displayName: 'Admin Self',
          isAdmin: true,
          functions: [],
          isSelf: true,
        }) ] } }
      }
      return { ok: false, status: 404, body: {} }
    })
    render(<TeamSection />)

    expect(await screen.findByText('Anna Sales')).toBeTruthy()
    expect(screen.getByText('Admin Self')).toBeTruthy()
    expect(screen.getByRole('button', { name: '新增账号' })).toBeTruthy()
    // Function labels are rendered for a scoped member.
    await waitFor(() => expect(screen.getByText('线索池、统一回复')).toBeTruthy())
  })

  it('wraps member actions when the settings column is narrow', async () => {
    setSession(ADMIN_SESSION)
    stubFetch((path) => path.endsWith('/api/v1/members')
      ? { ok: true, body: { members: [memberRow({ displayName: 'A very long sales representative name' })] } }
      : { ok: false, status: 404, body: {} })
    render(<TeamSection />)

    const row = (await screen.findByText('A very long sales representative name')).closest('div.flex.items-center.justify-between')
    expect(row?.classList.contains('flex-wrap')).toBe(true)
    expect(row?.querySelector('div.ml-auto')?.classList.contains('flex-wrap')).toBe(true)
  })

  it('surfaces a manual retry when the lead-assignment mirror fails, and never claims it will self-heal', async () => {
    setSession(ADMIN_SESSION)
    let mirrorAttempts = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = typeof input === 'string' ? input : input.toString()
      const method = init?.method ?? 'GET'
      const reply = (ok: boolean, status: number, body: unknown) =>
        ({ ok, status, json: async () => body }) as Response

      if (path.endsWith('/api/v1/workspace-members')) {
        mirrorAttempts += 1
        // First attempt fails; the retry the admin triggers succeeds.
        return mirrorAttempts === 1
          ? reply(false, 503, { ok: false, error: { message: '分配名单暂时不可用' } })
          : reply(true, 201, { ok: true, member: { id: 'crm-1' } })
      }
      if (path.endsWith('/api/v1/members')) {
        if (method === 'POST') return reply(true, 201, memberRow({ email: 'anna@aivoya.test', displayName: 'Anna Sales' }))
        return reply(true, 200, { members: [memberRow()] })
      }
      return reply(false, 404, {})
    }))
    render(<TeamSection />)

    fireEvent.click(await screen.findByRole('button', { name: '新增账号' }))
    fireEvent.change(screen.getByPlaceholderText('sales@example.com'), { target: { value: 'anna@aivoya.test' } })
    fireEvent.change(screen.getByPlaceholderText('张三'), { target: { value: 'Anna Sales' } })
    fireEvent.change(screen.getByPlaceholderText('至少 12 位，交付给该销售登录'), { target: { value: 'correct-horse-battery' } })
    fireEvent.click(screen.getByRole('button', { name: '创建账号' }))

    // The account exists, so the message must not read as a failure — but it must also
    // not promise a background sync, because nothing in the system performs one.
    expect(await screen.findByText('账号已创建，但未进入线索分配名单')).toBeTruthy()
    expect(screen.queryByText(/稍后自动完成/u)).toBeNull()

    const retry = screen.getByRole('button', { name: '重试同步' })
    fireEvent.click(retry)

    await waitFor(() => expect(screen.getByText('Anna Sales 已进入线索分配名单')).toBeTruthy())
    expect(screen.queryByRole('button', { name: '重试同步' })).toBeNull()
    expect(mirrorAttempts).toBe(2)
  })
})
