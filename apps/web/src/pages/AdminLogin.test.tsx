// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import AdminLogin from './AdminLogin'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('reports server failures without blaming operator credentials', async () => {
  vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(JSON.stringify({ challengeRequired: false })))
    .mockResolvedValueOnce(new Response('{}', { status: 500 }))
  render(<MemoryRouter><AdminLogin /></MemoryRouter>)
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('邮箱'), 'operator@example.com')
  await user.type(screen.getByLabelText('密码'), 'fixture-password')
  await user.click(screen.getByRole('button', { name: '登 录' }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('登录服务暂时不可用'))
})

it('offers web verification instead of sending the user to a desktop client', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ challengeRequired: true })))
  render(<MemoryRouter><AdminLogin /></MemoryRouter>)
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('邮箱'), 'operator@example.com')
  await user.type(screen.getByLabelText('密码'), 'fixture-password')
  await user.click(screen.getByRole('button', { name: '登 录' }))
  expect(await screen.findByRole('button', { name: '前往网页登录验证' })).toBeTruthy()
  expect(fetcher).toHaveBeenCalledTimes(1)
})
