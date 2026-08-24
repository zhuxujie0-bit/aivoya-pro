// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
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

describe('TeamSection preset accounts', () => {
  it('shows the current administrator and no self-service account controls', () => {
    setSession(ADMIN_SESSION)
    render(<TeamSection />)

    expect(screen.getByText('Aivoya Workspace Admin')).toBeTruthy()
    expect(screen.getByText('workspace-admin@aivoya.syzqai.com')).toBeTruthy()
    expect(screen.getByText('管理员')).toBeTruthy()
    expect(screen.getByText('当前账户与功能权限')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '新建子账号' })).toBeNull()
    expect(screen.queryByRole('button', { name: '编辑功能' })).toBeNull()
    expect(screen.queryByText(/试产|预置|Owner|1 个管理员|10 个体验账号/)).toBeNull()
  })

  it('identifies a signed-in experience account without exposing management actions', () => {
    setSession(MEMBER_SESSION)
    render(<TeamSection />)

    expect(screen.getByText('Aivoya 特邀先享 · LP-001')).toBeTruthy()
    expect(screen.getByText('launch-001@aivoya.syzqai.com')).toBeTruthy()
    expect(screen.getByText('成员')).toBeTruthy()
    expect(screen.queryByText('管理员')).toBeNull()
    expect(screen.queryByRole('button', { name: '新建子账号' })).toBeNull()
    expect(screen.queryByText(/试产|预置|Owner|1 个管理员|10 个体验账号/)).toBeNull()
  })
})
