// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DesktopAuthBridge } from '../../../shared/ipc.js'
import { LoginPage } from './LoginPage.js'

afterEach(cleanup)

describe('LoginPage', () => {
  it('clears the password after a successful sign in', async () => {
    const login = vi.fn(async () => ({
      ok: true as const,
      state: { signedIn: false as const, secureStorageUnavailable: false },
    }))
    const auth = { state: vi.fn(), login, logout: vi.fn() } satisfies DesktopAuthBridge
    const user = userEvent.setup()
    render(<LoginPage auth={auth} />)

    await user.type(screen.getByLabelText('邮箱'), 'buyer@example.com')
    const password = screen.getByLabelText('密码')
    await user.type(password, 'a-secure-password')
    await user.click(screen.getByRole('button', { name: '登录 Aivoya' }))

    await waitFor(() => expect(login).toHaveBeenCalledTimes(1))
    expect((password as HTMLInputElement).value).toBe('')
  })

  it('asks for a tenant only after the API requires one and still clears the password', async () => {
    const auth = {
      state: vi.fn(),
      login: vi.fn(async () => ({
        ok: false as const,
        code: 'AUTH_TENANT_REQUIRED',
        message: '请选择企业空间',
      })),
      logout: vi.fn(),
    } satisfies DesktopAuthBridge
    const user = userEvent.setup()
    render(<LoginPage auth={auth} />)

    await user.type(screen.getByLabelText('邮箱'), 'buyer@example.com')
    const password = screen.getByLabelText('密码')
    await user.type(password, 'a-secure-password')
    await user.click(screen.getByRole('button', { name: '登录 Aivoya' }))

    expect(await screen.findByLabelText('企业空间')).toBeTruthy()
    expect((password as HTMLInputElement).value).toBe('')
  })
})
