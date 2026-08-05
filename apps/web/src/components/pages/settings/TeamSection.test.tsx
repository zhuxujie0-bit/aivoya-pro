// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TeamSection } from './TeamSection'

const crmApi = vi.hoisted(() => ({
  createWorkspaceMember: vi.fn(),
  listWorkspaceMembers: vi.fn(),
}))

vi.mock('@/lib/crm/client', () => crmApi)

beforeEach(() => {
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
  window.IntersectionObserver = class {
    readonly root = null
    readonly rootMargin = '0px'
    readonly thresholds = [0]
    disconnect() {}
    observe() {}
    takeRecords(): IntersectionObserverEntry[] { return [] }
    unobserve() {}
  }
  crmApi.listWorkspaceMembers.mockResolvedValue({
    ok: true,
    members: [
      {
        id: 'member-1',
        email: 'owner@example.com',
        displayName: 'Real Owner',
        role: 'admin',
        status: 'active',
        createdAt: '2026-07-30T10:00:00.000Z',
      },
      {
        id: 'member-2',
        email: 'sales@example.com',
        displayName: 'Real Sales',
        role: 'member',
        status: 'active',
        createdAt: '2026-07-30T11:00:00.000Z',
      },
    ],
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Team Settings persisted member data', () => {
  it('fails closed without requesting members anonymously and preserves the empty table presentation', async () => {
    render(<TeamSection />)
    await act(async () => undefined)

    expect(crmApi.listWorkspaceMembers).not.toHaveBeenCalled()
    expect(screen.getByText('0 名成员 · 角色决定可见模块与授权范围')).toBeTruthy()
    expect(screen.queryByText('Real Owner')).toBeNull()
    expect(screen.queryByText('Real Sales')).toBeNull()
    expect(screen.queryByText('张睿')).toBeNull()
    expect(screen.queryByText('李牧')).toBeNull()

    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      '成员',
      '角色',
      '权限范围',
      '最近活跃',
      '操作',
    ])
    expect(screen.getByRole('button', { name: '邀请成员' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '管理停用策略' })).toBeTruthy()
  })

  it('does not provision a member when the existing invitation form lacks a display name', async () => {
    const success = vi.spyOn(toast, 'success')
    const user = userEvent.setup()
    render(<TeamSection />)

    await user.click(screen.getByRole('button', { name: '邀请成员' }))
    await user.type(screen.getByPlaceholderText('name@jingcheng-auto.com'), 'new@example.com')
    await user.click(screen.getByRole('button', { name: '发送邀请' }))

    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())
    expect(crmApi.createWorkspaceMember).not.toHaveBeenCalled()
    expect(success).not.toHaveBeenCalled()
  })

  it('does not report durable success for member actions that lack required transfer inputs', async () => {
    const success = vi.spyOn(toast, 'success')
    const user = userEvent.setup()
    render(<TeamSection />)

    await user.click(screen.getByRole('button', { name: '管理停用策略' }))

    expect(success).not.toHaveBeenCalled()
  })
})
