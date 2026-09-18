// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AppLayout from './AppLayout'
import { PageHeader } from '@/components/shared/PageHeader'
import { useNotifications } from './useNotifications'
import { getSession, setSession, type WorkspaceSession } from '@/lib/team/session'
import { LanguageProvider } from '@/i18n/LanguageProvider'

vi.mock('@/lib/products/client', () => ({ getGrowthRunAgentStats: vi.fn() }))
import { getGrowthRunAgentStats } from '@/lib/products/client'

vi.mock('./useNotifications', () => ({ useNotifications: vi.fn() }))

const WORKSPACE_ADMIN: WorkspaceSession = {
  userId: '10000000-0000-4000-8000-000000000001',
  email: 'workspace-admin@aivoya.syzqai.com',
  displayName: 'Aivoya Workspace Admin',
  role: 'admin',
  functions: [],
  authMethod: 'password',
}

beforeEach(() => {
  vi.mocked(getGrowthRunAgentStats).mockReset()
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
  vi.mocked(useNotifications).mockReturnValue({
    loading: false, items: [], unreadCount: 0, inboxUnreadCount: 0, pendingReviewCount: 0, error: false,
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function renderLayout() {
  return render(
    <LanguageProvider>
      <MemoryRouter initialEntries={['/settings']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="settings" element={<div>Settings body</div>} />
            <Route path="campaigns" element={<div>Campaigns body</div>} />
            <Route path="agents" element={<div>Agents body</div>} />
            <Route path="pricing" element={<div>Pricing body</div>} />
          </Route>
          <Route path="login" element={<div>Login destination</div>} />
        </Routes>
      </MemoryRouter>
    </LanguageProvider>,
  )
}

describe('authenticated application shell', () => {
  it.each([
    ['free', '免费版', 'Free'],
    ['pro', '专业版', 'Pro'],
    ['team', '团队版', 'Team'],
    ['enterprise', '企业版', 'Enterprise'],
    ['custom-plan', '企业版', '企业版'],
    ['__proto__', '自定义方案', '自定义方案'],
    [undefined, '旧版方案', '旧版方案'],
  ])('translates the %s subscription after refreshing a cached session without changing identity or refetching on toggle', async (planKey, planName, englishName) => {
    const displayName = '王测试'
    setSession({ ...WORKSPACE_ADMIN, displayName, planName })
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input) !== '/api/v1/me') return new Response('{}', { status: 404 })
      return new Response(JSON.stringify({
        user: { id: WORKSPACE_ADMIN.userId, email: WORKSPACE_ADMIN.email, displayName },
        membership: { roles: ['tenant_admin'] },
        subscription: { planKey, planName, endsAt: null },
      }), { headers: { 'Content-Type': 'application/json' } })
    })
    const user = userEvent.setup()
    renderLayout()

    await waitFor(() => expect(getSession()?.planKey).toBe(planKey))
    expect(screen.getByRole('button', { name: '账号菜单' }).textContent).toContain(`管理员 · ${planName}`)
    const requests = fetcher.mock.calls.length

    await user.click(screen.getByRole('button', { name: 'English' }))
    expect(screen.getByRole('button', { name: 'Account menu' }).textContent).toContain(`Admin · ${englishName}`)
    expect(screen.getByText(displayName)).toBeTruthy()
    expect(getSession()?.planName).toBe(planName)

    for (const menu of ['Account menu', 'User menu']) {
      await user.click(screen.getByRole('button', { name: menu }))
      expect(screen.getByText(`${displayName} · Admin · ${englishName}`)).toBeTruthy()
      await user.keyboard('{Escape}')
    }
    await user.click(screen.getByRole('button', { name: 'Chinese' }))
    expect(screen.getByRole('button', { name: '账号菜单' }).textContent).toContain(`管理员 · ${planName}`)
    expect(fetcher.mock.calls).toHaveLength(requests)
  })

  it('keeps protected routes behind the login entry', () => {
    renderLayout()

    expect(screen.getByText('Login destination')).toBeTruthy()
    expect(screen.queryByText('Settings body')).toBeNull()
  })

  it('顶栏显示当前页上报的标题与副标题，且整页只有这一个 heading', async () => {
    setSession(WORKSPACE_ADMIN)
    render(
      <LanguageProvider>
        <MemoryRouter initialEntries={['/settings']}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="settings" element={<PageHeader title="内容资产" description="共 8 份资产" />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </LanguageProvider>,
    )

    // 副标题是页面算出来的动态文案，只能由页面上报——这正是要有 PageHeadingProvider 的原因。
    await waitFor(() => expect(screen.getByRole('heading', { name: '内容资产' })).toBeTruthy())
    expect(screen.getByText('共 8 份资产')).toBeTruthy()
    // 标题只在顶栏出现一次：正文里的那个 h1 已经去掉，此前每页有两个 h1。
    expect(screen.getAllByRole('heading', { name: '内容资产' })).toHaveLength(1)
  })

  it('页面没有上报标题时，顶栏回退到按路由取的页名', () => {
    setSession(WORKSPACE_ADMIN)
    renderLayout()

    expect(screen.getByRole('heading', { name: '系统设置' })).toBeTruthy()
  })

  it('shows the formal login identity instead of the demo user', async () => {
    setSession(WORKSPACE_ADMIN)
    const user = userEvent.setup()
    renderLayout()

    expect(screen.getByText('Aivoya Workspace Admin')).toBeTruthy()
    expect(screen.getByText('管理员')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '用户菜单' }))
    expect(screen.getByText('workspace-admin@aivoya.syzqai.com')).toBeTruthy()
    expect(screen.queryByText('张睿 · 国际业务总监')).toBeNull()
  })

  it('opens the account menu from the sidebar user card', async () => {
    setSession(WORKSPACE_ADMIN)
    const user = userEvent.setup()
    renderLayout()

    await user.click(screen.getByRole('button', { name: '账号菜单' }))

    expect(screen.getByRole('menuitem', { name: '账号与团队设置' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '退出登录' })).toBeTruthy()
  })

  it('restores operator admin access and makes Pricing visible from a cached member session', async () => {
    setSession({ ...WORKSPACE_ADMIN, role: 'member', functions: [] })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input) !== '/api/v1/me') return new Response('{}', { status: 404 })
      return new Response(JSON.stringify({
        user: { id: WORKSPACE_ADMIN.userId, email: WORKSPACE_ADMIN.email, displayName: WORKSPACE_ADMIN.displayName },
        membership: { roles: ['operator'] },
        permissions: ['system.admin'],
      }), { headers: { 'Content-Type': 'application/json' } })
    })
    const user = userEvent.setup()
    renderLayout()

    const pricing = await screen.findByRole('button', { name: '价格与套餐' })
    expect(getSession()?.role).toBe('admin')
    expect(screen.getByText('管理员')).toBeTruthy()
    await user.click(pricing)
    expect(screen.getByText('Pricing body')).toBeTruthy()
  })

  it('names the review badge after what it actually counts and lands where those live', async () => {
    // pendingReviewCount 来自真实 pending-approval Message，与 Agent 审核队列同源。
    setSession(WORKSPACE_ADMIN)
    vi.mocked(useNotifications).mockReturnValue({
      loading: false, items: [], unreadCount: 0, inboxUnreadCount: 0, pendingReviewCount: 11, error: false,
    })
    const user = userEvent.setup()
    renderLayout()

    // 桌面与移动端各渲染一份侧栏，所以这里是复数。
    const badges = screen.getAllByRole('button', { name: /11\s*条内容待审核/ })
    expect(badges.length).toBeGreaterThan(0)
    await user.click(badges[0]!)
    expect(screen.getByText('Agents body')).toBeTruthy()
    expect(screen.queryByText('Campaigns body')).toBeNull()
  })

  it('shows the running Agent count from growth-run stats', async () => {
    setSession(WORKSPACE_ADMIN)
    vi.mocked(getGrowthRunAgentStats).mockResolvedValue({
      agents: [],
      today: { executionCount: 0, successRate: null, averageDurationMs: null },
      running: 1,
    })
    renderLayout()

    expect(await screen.findByRole('button', { name: '1 个 Agent 运行中' })).toBeTruthy()
    expect(getGrowthRunAgentStats).toHaveBeenCalledTimes(1)
  })

  it('shows an unavailable marker when growth-run stats fail', async () => {
    setSession(WORKSPACE_ADMIN)
    vi.mocked(getGrowthRunAgentStats).mockRejectedValue(new Error('stats unavailable'))
    renderLayout()

    expect(await screen.findByText('— 个 Agent 运行中')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '0 个 Agent 运行中' })).toBeNull()
  })

  it('revokes the server session, clears the workspace session, and enters login', async () => {
    setSession(WORKSPACE_ADMIN)
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }))
    const user = userEvent.setup()
    renderLayout()

    await user.click(screen.getByRole('button', { name: '用户菜单' }))
    await user.click(screen.getByRole('menuitem', { name: '退出登录' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/auth/logout', {
      method: 'POST',
      credentials: 'include',
    }))
    expect(getSession()).toBeNull()
    expect(screen.getByText('Login destination')).toBeTruthy()
  })
})
