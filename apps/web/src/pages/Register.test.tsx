// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import Register from './Register'
import { listRegisteredAccounts } from '@/lib/team/account-registry'
import { getSession } from '@/lib/team/session'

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
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderPage() {
  return render(
    <MemoryRouter>
      <Register />
    </MemoryRouter>,
  )
}

async function fillForm(overrides: Partial<Record<'company' | 'name' | 'email' | 'password' | 'confirm', string>> = {}) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('公司名称'), overrides.company ?? '宁波精成汽车部件有限公司')
  await user.type(screen.getByLabelText('姓名'), overrides.name ?? '张睿')
  await user.type(screen.getByLabelText('工作邮箱'), overrides.email ?? 'zhang@newco.com')
  await user.type(screen.getByLabelText('密码'), overrides.password ?? 'supersafe1')
  await user.type(screen.getByLabelText('确认密码'), overrides.confirm ?? 'supersafe1')
  return user
}

describe('Register page', () => {
  it('creates a registered account and signs the owner in as admin', async () => {
    renderPage()
    const user = await fillForm()
    await user.click(screen.getByRole('button', { name: '创建账号' }))

    await waitFor(() => expect(listRegisteredAccounts()).toHaveLength(1))
    const account = listRegisteredAccounts()[0]!
    expect(account.email).toBe('zhang@newco.com')
    expect(account.company).toBe('宁波精成汽车部件有限公司')

    const session = getSession()
    expect(session?.role).toBe('admin')
    expect(session?.email).toBe('zhang@newco.com')
  })

  it('rejects mismatched passwords without creating an account', async () => {
    renderPage()
    const user = await fillForm({ confirm: 'different1' })
    await user.click(screen.getByRole('button', { name: '创建账号' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveProperty('textContent', '两次输入的密码不一致'))
    expect(listRegisteredAccounts()).toHaveLength(0)
    expect(getSession()).toBeNull()
  })

  it('rejects a weak password', async () => {
    renderPage()
    const user = await fillForm({ password: 'short', confirm: 'short' })
    await user.click(screen.getByRole('button', { name: '创建账号' }))

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('8'))
    expect(listRegisteredAccounts()).toHaveLength(0)
  })
})
