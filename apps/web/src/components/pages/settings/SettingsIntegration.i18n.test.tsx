// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { MemoryRouter } from 'react-router'

import { LanguageProvider } from '@/i18n/LanguageProvider'
import { LanguageToggle } from '@/i18n/LanguageToggle'
import { BillingSection } from './BillingSection'
import { TeamSection } from './TeamSection'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('framer-motion', async () => {
  const React = await import('react')
  return { motion: new Proxy({}, {
    get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ['initial', 'animate', 'exit', 'transition', 'whileInView', 'viewport']) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  }) }
})

const member = {
  membershipId: '20000000-0000-4000-8000-000000000001',
  userId: '30000000-0000-4000-8000-000000000001',
  email: 'member@example.com', displayName: '张三', status: 'ACTIVE',
  isAdmin: false, functions: ['leads', 'inbox'], isSelf: false,
  joinedAt: '2026-08-01T00:00:00.000Z',
}
const invite = {
  id: '40000000-0000-4000-8000-000000000001', email: 'colleague@example.com', displayName: '李四',
  isAdmin: false, functions: ['leads', 'inbox'], expiresAt: '2026-10-08T00:00:00.000Z',
  acceptUrl: 'https://aivoya.test/#/accept-invite?token=test-token',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

beforeEach(() => localStorage.setItem('aivoya_locale', 'en'))
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('settings merge preserves current flows in both languages', () => {
  it.each([
    ['free', '免费版', 'Free'],
    ['pro', '专业版', 'Pro'],
    ['team', '团队版', 'Team'],
    ['enterprise', '企业版', 'Enterprise'],
    ['custom-plan', '企业版', '企业版'],
    ['constructor', '自定义方案', '自定义方案'],
  ])('uses the %s subscription identity to localize the current plan without changing account data or refetching', async (planKey, planName, englishName) => {
    localStorage.setItem('aivoya_locale', 'zh')
    const fetcher = vi.fn(async () => json({
      tenant: { accountManagerName: '张经理', accountManagerEmail: 'manager@example.com' },
      subscription: { planKey, planName, endsAt: null },
      entitlements: [],
    }))
    vi.stubGlobal('fetch', fetcher)
    render(<MemoryRouter><LanguageProvider><LanguageToggle /><BillingSection readOnly /></LanguageProvider></MemoryRouter>)
    expect(await screen.findByText(planName)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(screen.getByText(englishName)).toBeTruthy()
    expect(screen.getByText('张经理')).toBeTruthy()
    expect(screen.getByText('manager@example.com')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Chinese' }))
    expect(screen.getByText(planName)).toBeTruthy()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('keeps members read-only, displays live remaining credits, and preserves API plan and account names', async () => {
    const fetcher = vi.fn(async () => json({
      tenant: { accountManagerName: '张经理', accountManagerEmail: null },
      subscription: { planName: '专业版', endsAt: null },
      entitlements: [{ key: 'lead.search', kind: 'QUOTA', enabled: true, limit: '100', used: '95', reserved: '0' }],
    }))
    vi.stubGlobal('fetch', fetcher)
    render(<MemoryRouter><LanguageProvider><LanguageToggle /><BillingSection readOnly /></LanguageProvider></MemoryRouter>)
    expect(await screen.findByText('Overseas buyer search')).toBeTruthy()
    expect(screen.getByText('5')).toBeTruthy()
    expect(screen.getByText('(95/100)')).toBeTruthy()
    expect(screen.getByText('专业版')).toBeTruthy()
    expect(screen.getByText('张经理')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Buy credits/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Purchase More' })).toBeNull()
    fireEvent.click(screen.getByText('中文'))
    expect(screen.getByText('海外买家搜索')).toBeTruthy()
    expect(screen.getByText('（95/100）')).toBeTruthy()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('keeps the administrator purchase action and catalog prices while translating checkout', async () => {
    const pendingIntent = deferred<Response>()
    const purchases: RequestInit[] = []
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (input === '/api/v1/me/billing-intent') { purchases.push(init!); return pendingIntent.promise }
      return json({ entitlements: [{ key: 'lead.search', kind: 'QUOTA', enabled: true, limit: '100', used: '95', reserved: '0' }] })
    })
    render(<MemoryRouter><LanguageProvider><LanguageToggle /><BillingSection /></LanguageProvider></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Running low · Buy credits →' }))
    expect(screen.getByText('Buy · Search pack')).toBeTruthy()
    expect(screen.getByText('Overseas buyer search · 100 credits per pack · ¥149')).toBeTruthy()
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '2' } })
    expect(screen.getByText('¥298')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Purchase' }))
    expect(screen.getByRole('button', { name: 'Confirm Purchase' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByText('中文'))
    expect(screen.getByRole('spinbutton')).toHaveProperty('value', '2')
    await act(async () => { pendingIntent.resolve(json({})) })
    expect(purchases).toHaveLength(1)
    expect(purchases[0]).toMatchObject({ method: 'POST', credentials: 'include' })
    expect(JSON.parse(String(purchases[0].body))).toEqual({ kind: 'topup', packId: 'pack.search.100', quantity: 2 })
    expect(toast.success).toHaveBeenCalledWith('已提交加购申请', {
      description: '客户经理会尽快为您开通额度',
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each(['local', 'source'] as const)('preserves provenance and the current locale for a deferred %s purchase error', async (kind) => {
    const pendingIntent = deferred<Response>()
    vi.stubGlobal('fetch', async (input: string) => {
      if (input === '/api/v1/me/billing-intent') return pendingIntent.promise
      return json({ entitlements: [{ key: 'lead.search', kind: 'QUOTA', enabled: true, limit: '100', used: '95', reserved: '0' }] })
    })
    render(<MemoryRouter><LanguageProvider><LanguageToggle /><BillingSection /></LanguageProvider></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Running low · Buy credits →' }))
    fireEvent.click(screen.getByText('中文'))
    fireEvent.click(screen.getByRole('button', { name: '确认购买' }))
    fireEvent.click(screen.getByText('EN'))
    await act(async () => {
      if (kind === 'local') pendingIntent.resolve(json({}, 503))
      else pendingIntent.reject(new Error('提交失败，请稍后重试或联系客户经理'))
    })
    expect(toast.error).toHaveBeenCalledWith(kind === 'local'
      ? 'Submission failed. Please try again later or contact your account manager.'
      : '提交失败，请稍后重试或联系客户经理')
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Confirm Purchase' })).toHaveProperty('disabled', false)
  })

  it('creates an invitation with unchanged names and permission IDs and copies its returned URL', async () => {
    let invitationBody: unknown
    const copied: string[] = []
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: async (text: string) => { copied.push(text) } } })
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (input.endsWith('/invites')) {
        if (init?.method === 'POST') { invitationBody = JSON.parse(String(init.body)); return json(invite, 201) }
        return json({ invites: [] })
      }
      return json({ members: [member] })
    })
    render(<MemoryRouter><LanguageProvider><TeamSection /></LanguageProvider></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Invite Member' }))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'Colleague@example.com' } })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '李四' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Invitation Link' }))
    expect(await screen.findByText('Invitation link created')).toBeTruthy()
    expect(invitationBody).toEqual({ email: 'colleague@example.com', displayName: '李四', functions: ['leads', 'inbox'], isAdmin: false })
    expect(screen.getByDisplayValue(invite.acceptUrl)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Copy Link' }))
    await waitFor(() => expect(copied).toEqual([invite.acceptUrl]))
  })

  it('keeps pending-invite revocation and password resets, translating notices but preserving source identity', async () => {
    const mutations: string[] = []
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') { mutations.push(input); return new Response(null, { status: 204 }) }
      if (input.endsWith('/reset-password')) { mutations.push(input); return json({ ...invite, displayName: member.displayName, email: member.email }) }
      if (input.endsWith('/invites')) return json({ invites: [invite] })
      return json({ members: [member] })
    })
    render(<MemoryRouter><LanguageProvider><TeamSection /></LanguageProvider></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }))
    expect(await screen.findByText('Invitation to colleague@example.com revoked')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reset Password' }))
    expect(await screen.findByText('Password reset link created for 张三')).toBeTruthy()
    expect(screen.getByText('Password reset link created')).toBeTruthy()
    expect(mutations).toEqual([
      `/api/v1/members/invites/${invite.id}`,
      `/api/v1/members/${member.membershipId}/reset-password`,
    ])
  })

  it('uses the completion locale for deferred invitation creation and clipboard success', async () => {
    const pendingInvite = deferred<Response>()
    const pendingCopy = deferred<void>()
    const copied: string[] = []
    const requests: string[] = []
    let invitationBody: unknown
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: (text: string) => { copied.push(text); return pendingCopy.promise } } })
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      requests.push(`${init?.method ?? 'GET'} ${input}`)
      if (input.endsWith('/invites')) {
        if (init?.method === 'POST') { invitationBody = JSON.parse(String(init.body)); return pendingInvite.promise }
        return json({ invites: [] })
      }
      return json({ members: [member] })
    })
    render(<MemoryRouter><LanguageProvider><LanguageToggle /><TeamSection /></LanguageProvider></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Invite Member' }))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'Colleague@example.com' } })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '李四' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Invitation Link' }))
    const requestsBeforeToggle = [...requests]
    fireEvent.click(screen.getByText('中文'))
    expect(screen.getByLabelText('姓名')).toHaveProperty('value', '李四')
    expect(screen.getByLabelText('邮箱')).toHaveProperty('value', 'Colleague@example.com')
    expect(requests).toEqual(requestsBeforeToggle)
    await act(async () => { pendingInvite.resolve(json(invite, 201)) })
    expect(invitationBody).toEqual({ email: 'colleague@example.com', displayName: '李四', functions: ['leads', 'inbox'], isAdmin: false })
    expect(toast.success).toHaveBeenLastCalledWith('邀请链接已生成', { description: '把链接复制发给同事即可' })
    expect(screen.getByDisplayValue(invite.acceptUrl)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '复制链接' }))
    const requestsBeforeCopyToggle = [...requests]
    fireEvent.click(screen.getByText('EN'))
    await act(async () => { pendingCopy.resolve() })
    expect(copied).toEqual([invite.acceptUrl])
    expect(requests).toEqual(requestsBeforeCopyToggle)
    expect(toast.success).toHaveBeenLastCalledWith('Invitation link copied', {
      description: 'Send this link to your colleague so they can set their own password and sign in. This link is shown only once, so copy it now.',
    })
  })

  it('uses the completion locale when copying a password reset link fails', async () => {
    const pendingCopy = deferred<void>()
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: () => pendingCopy.promise } })
    vi.stubGlobal('fetch', async (input: string) => {
      if (input.endsWith('/reset-password')) return json({ ...invite, displayName: member.displayName, email: member.email })
      if (input.endsWith('/invites')) return json({ invites: [] })
      return json({ members: [member] })
    })
    render(<MemoryRouter><LanguageProvider><LanguageToggle /><TeamSection /></LanguageProvider></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Reset Password' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Copy Link' }))
    fireEvent.click(screen.getByText('中文'))
    await act(async () => { pendingCopy.reject(new Error('Clipboard unavailable')) })
    expect(toast.error).toHaveBeenCalledWith('复制失败，请手动选择链接复制')
    expect(screen.getByDisplayValue(invite.acceptUrl)).toBeTruthy()
  })
})
