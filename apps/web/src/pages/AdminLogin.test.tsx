// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import AdminLogin from './AdminLogin'

vi.mock('playcaptcha', () => ({
  ClawCaptcha: ({ onVerify }: { onVerify: () => void }) => (
    <button type="button" onClick={onVerify}>完成抓取验证</button>
  ),
}))

afterEach(() => { cleanup(); vi.restoreAllMocks() })

async function signIn() {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('邮箱'), 'operator@example.com')
  await user.type(screen.getByLabelText('密码'), 'fixture-password')
  await user.click(screen.getByRole('button', { name: '登 录' }))
  return user
}

it('reports server failures without blaming operator credentials', async () => {
  vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(JSON.stringify({ challengeRequired: false })))
    .mockResolvedValueOnce(new Response('{}', { status: 500 }))
  render(<MemoryRouter><AdminLogin /></MemoryRouter>)
  await signIn()
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('登录服务暂时不可用'))
})

it('当场完成人机验证，而不是把内部同事赶去别处验证', async () => {
  // 这条替换的旧用例断言的是「显示『前往网页登录验证』按钮」——那正是要修掉的行为：
  // 内部入口遇到验证要求时并不验证，只是把人挡在门外。它的另一面是内部登录页硬编码
  // remember=true，从而**跳过**了客户端必须完成的人机验证（服务端策略就是 `!remember`），
  // 于是守着全部客户账目的后台，认证强度反而低于它保护的产品本身。
  const fetcher = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(JSON.stringify({ challengeRequired: true, challengeId: 'c'.repeat(43) })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ proof: 'p'.repeat(43) })))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({
      user: { id: '1', email: 'operator@example.com', displayName: '运营' },
      membership: { roles: ['admin'] },
      permissions: ['system.admin'],
    })))
  render(<MemoryRouter><AdminLogin /></MemoryRouter>)
  const user = await signIn()

  const captcha = await screen.findByRole('button', { name: '完成抓取验证' })
  await user.click(captcha)

  await waitFor(() => {
    const paths = fetcher.mock.calls.map(([input]) => String(input))
    // 凭据提交到**内部专用**端点：权限校验在服务端、写 Cookie 之前完成，
    // 而不是先拿到会话再靠前端查 /me 补救。
    expect(paths).toContain('/api/v1/auth/internal/login')
    expect(paths).toContain('/api/v1/auth/human-verification')
  })
})

it('询问验证要求时声明 remember=false，人机验证才会生效', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(JSON.stringify({ challengeRequired: false })))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({
      user: { id: '1', email: 'operator@example.com', displayName: '运营' },
      membership: { roles: ['admin'] },
      permissions: ['system.admin'],
    })))
  render(<MemoryRouter><AdminLogin /></MemoryRouter>)
  await signIn()

  await waitFor(() => expect(fetcher.mock.calls.length).toBeGreaterThan(0))
  const intent = JSON.parse(String((fetcher.mock.calls[0]![1] as RequestInit).body)) as { remember: boolean }
  expect(intent.remember).toBe(false)
})
