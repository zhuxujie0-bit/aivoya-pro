// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TeamSection } from './TeamSection'
import { createSubAccount } from '@/lib/team/sub-account-store'
import { ownerSession, setSession, type WorkspaceSession } from '@/lib/team/session'
import { SUB_ACCOUNT_LIMIT } from '@/lib/team/workspace-access'

beforeEach(() => {
  window.localStorage.clear()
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
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const MEMBER_SESSION: WorkspaceSession = {
  userId: 'sub-rep@example.com',
  email: 'rep@example.com',
  displayName: 'Rep',
  role: 'member',
  functions: ['leads'],
}

describe('TeamSection sub-account management', () => {
  it('lets an admin create a sub-account that appears in the table', async () => {
    setSession(ownerSession())
    const user = userEvent.setup()
    render(<TeamSection />)

    expect(screen.getByText(`0/${SUB_ACCOUNT_LIMIT} 个子账号 · 管理员可分配可用功能`)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '新建子账号' }))
    await user.type(screen.getByPlaceholderText('王珂'), '王珂')
    await user.type(screen.getByPlaceholderText('name@jingcheng-auto.com'), 'wangke@jingcheng-auto.com')
    await user.click(screen.getByRole('button', { name: '创建子账号' }))

    await waitFor(() => expect(screen.getByText('wangke@jingcheng-auto.com')).toBeTruthy())
    expect(screen.getByText(`1/${SUB_ACCOUNT_LIMIT} 个子账号 · 管理员可分配可用功能`)).toBeTruthy()
    // Default granted functions render as chips.
    const table = screen.getByRole('table')
    expect(within(table).getByText('线索池')).toBeTruthy()
    expect(within(table).getByText('统一回复')).toBeTruthy()
  })

  it('disables creation once the 10 sub-account limit is reached', () => {
    setSession(ownerSession())
    for (let i = 0; i < SUB_ACCOUNT_LIMIT; i += 1) {
      createSubAccount({ email: `member-${i}@example.com`, displayName: `Member ${i}` })
    }
    render(<TeamSection />)

    expect(screen.getByText(`${SUB_ACCOUNT_LIMIT}/${SUB_ACCOUNT_LIMIT} 个子账号 · 管理员可分配可用功能`)).toBeTruthy()
    expect(screen.getByRole('button', { name: '新建子账号' })).toHaveProperty('disabled', true)
  })

  it('is read-only for a non-admin session', () => {
    setSession(MEMBER_SESSION)
    createSubAccount({ email: 'peer@example.com', displayName: 'Peer' })
    render(<TeamSection />)

    expect(screen.queryByRole('button', { name: '新建子账号' })).toBeNull()
    expect(screen.getByText('仅管理员可管理')).toBeTruthy()
    // Sub-accounts are still visible, but no management actions render.
    expect(screen.getByText('peer@example.com')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '编辑功能' })).toBeNull()
  })
})
