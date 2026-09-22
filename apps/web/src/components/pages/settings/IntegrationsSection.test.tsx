// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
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
  it('does not claim unsupported provider connections or show mock usage metrics', async () => {
    stubEmailFetch({ connections: [] })

    render(<IntegrationsSection />)

    // 等真正可用的那张卡先出来，下面的「没有」才是结论而不是还没渲染。
    expect(await screen.findByText('企业邮箱（SMTP / IMAP）')).toBeTruthy()
    // 尚未接入的集成整张卡都不渲染了（见 data.ts 的 comingSoon），
    // 所以连「连接状态接口暂未接入」这句也不该再出现。
    expect(screen.queryByText('连接状态接口暂未接入')).toBeNull()
    expect(screen.queryByText('4,218')).toBeNull()
    expect(screen.queryByText('12,040')).toBeNull()
    expect(screen.queryByText('38 国')).toBeNull()
  })

  /**
   * 一屏六张卡片里五张点不动的「即将推出」，客户读到的不是功能丰富，是产品没做完；
   * 唯一能用的企业邮箱反而被埋在里面。未开发完的集成整张卡不渲染。
   */
  it('只展示真正可用的集成，未开发完的整张卡不渲染', async () => {
    stubEmailFetch({ connections: [] })

    render(<IntegrationsSection />)

    expect(await screen.findByText('企业邮箱（SMTP / IMAP）')).toBeTruthy()
    for (const hidden of ['联系人数据连接', '公开网页与地图连接', '海关数据（反向核验）', 'HubSpot CRM', '企业微信']) {
      expect(screen.queryByText(hidden)).toBeNull()
    }
    // 标题里的计数与列表共用同一个过滤结果，不会出现「6 个外部服务」却只画出 1 张卡。
    expect(screen.queryByText(/6 个外部服务/u)).toBeNull()
  })

  it('does not show a mailbox identity or delivery metrics when no mailbox is connected', async () => {
    stubEmailFetch({ connections: [] })

    render(<IntegrationsSection />)

    expect(await screen.findByText('企业邮箱（SMTP / IMAP）')).toBeTruthy()
    expect(screen.queryByText('sales@jingcheng-auto.com')).toBeNull()
    expect(screen.queryByText('送达率 99.1%')).toBeNull()
    expect(screen.queryByText('域名信誉：优')).toBeNull()
  })

  it('keeps integration cards and actions shrinkable at the narrow desktop width', async () => {
    stubEmailFetch({ connections: [] })

    render(<IntegrationsSection />)

    const card = (await screen.findByText('企业邮箱（SMTP / IMAP）')).closest('div.flex.gap-3')
    expect(card?.classList.contains('min-w-0')).toBe(true)
    expect(card?.classList.contains('flex-wrap')).toBe(true)
    expect(card?.querySelector('div.mt-2\\.5')).not.toBeNull()
  })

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
    // 状态过去直接透出枚举原值 `connected`，现在走中文映射。
    expect(screen.queryByText('Sales WhatsApp · 已连接 · 今日 4/100')).not.toBeNull()
    expect(document.body.textContent).not.toContain('connected')
  })

  it('shows an authentication failure for an errored mailbox record', async () => {
    stubEmailFetch({ connections: [emailConnection({ status: 'error', lastError: 'EMAIL_AUTHENTICATION_FAILED' })] })

    render(<IntegrationsSection />)

    expect(await screen.findByText('认证失败，请重新配置')).not.toBeNull()
    expect(within(emailCard()).queryByText('已连接')).toBeNull()
  })

  it('shows connected only for a connected mailbox record', async () => {
    stubEmailFetch({ connections: [emailConnection({ status: 'connected', lastError: null })] })

    render(<IntegrationsSection />)

    await waitFor(() => expect(within(emailCard()).queryByText('已连接')).not.toBeNull())
    expect(within(emailCard()).queryByText('认证失败，请重新配置')).toBeNull()
  })

  it('still surfaces a failed mailbox when a working one is listed ahead of it', async () => {
    // 这正是生产上的形态：两个账号，能用的排在前面，认证失败的排在后面。
    // 上面两个用例各自只给一个账号，所以谁也碰不到「只读第一个」这条路径。
    stubEmailFetch({ connections: [
      emailConnection({ id: 'ok', email: 'ok@example.com', status: 'connected', lastError: null }),
      emailConnection({ id: 'bad', email: 'bad@example.com', status: 'error', lastError: 'EMAIL_AUTHENTICATION_FAILED' }),
    ] })

    render(<IntegrationsSection />)

    await screen.findByText('企业邮箱（SMTP / IMAP）')
    const card = within(emailCard())
    // 有能用的账号，所以整体仍是「已连接」——
    await waitFor(() => expect(card.queryByText('已连接')).not.toBeNull())
    // 但坏掉的那个必须看得见，否则界面上它等于不存在。
    // 这里不用 emailCard()：它取的是徽章所在的那一行小 div，明细在它外面。
    expect((await screen.findByText(/bad@example\.com/)).textContent).toContain('认证失败')
    expect(screen.getByText(/ok@example\.com/).textContent).toContain('已连接')
  })

  it('shows an unconnected mailbox when there is no account record', async () => {
    stubEmailFetch({ connections: [] })

    render(<IntegrationsSection />)

    expect((await screen.findAllByText('未连接')).length).toBeGreaterThan(0)
  })
})

function emailCard() {
  return screen.getByText('企业邮箱（SMTP / IMAP）').closest('div.flex') as HTMLElement
}

function stubEmailFetch(input: { connections: unknown[] }) {
  const fetch = vi.fn(async (request: RequestInfo | URL, init?: RequestInit) => {
    const path = String(request)
    if (path === '/api/v1/channel-accounts' && init?.method === 'GET') return json({ ok: true, connections: input.connections })
    if (path === '/api/v1/linkedin/status' && init?.method === 'GET') return json({ ok: true, status: { configured: false, health: 'not_configured' } })
    if (path === '/api/v1/whatsapp/accounts' && init?.method === 'GET') return json({ ok: true, accounts: [] })
    throw new Error(`Unexpected request: ${path}`)
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

function emailConnection(overrides: Record<string, unknown> = {}) {
  return {
    id: 'email-account-1', providerId: 'custom-smtp', email: 'sales@example.com', displayName: 'Sales',
    status: 'connected', smtpHost: 'smtp.example.com', smtpPort: 465, imapHost: '', imapPort: null,
    security: 'ssl', dailyLimit: 40, minDelayMinutes: 6, sentToday: 0, lastTestAt: null,
    replySyncEnabled: false, lastError: null, ...overrides,
  }
}

function account() {
  return {
    id: 'account-1', ownerUserId: 'sales-1', phoneNumber: '+447700900123', displayName: 'Sales WhatsApp', status: 'connected', dailyLimit: 100, sentToday: 4,
    lastConnectedAt: '2026-07-29T09:00:00.000Z', lastDisconnectedAt: null, lastActivityAt: '2026-07-29T09:10:00.000Z', createdAt: '2026-07-01T09:00:00.000Z', updatedAt: '2026-07-29T09:10:00.000Z', reconnectAllowedAt: null, error: null,
  }
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
}
