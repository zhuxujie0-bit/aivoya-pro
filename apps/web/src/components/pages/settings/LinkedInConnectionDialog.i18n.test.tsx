// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { LanguageProvider, useLanguage } from '@/i18n/LanguageProvider'
import { LinkedInConnectionDialog } from './LinkedInConnectionDialog'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
function SwitchLanguage() {
  const { setLocale } = useLanguage()
  return <button onClick={() => setLocale('en')}>English</button>
}
beforeEach(() => { localStorage.clear(); vi.clearAllMocks() })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it.each(['network', 'source'] as const)('uses the current locale after a pending %s response without changing request data', async (kind) => {
  let resolve!: (response: Response) => void
  let reject!: (error: Error) => void
  const response = new Promise<Response>((yes, no) => { resolve = yes; reject = no })
  const fetcher = vi.fn<typeof fetch>(() => response)
  vi.stubGlobal('fetch', fetcher)
  render(<LanguageProvider><SwitchLanguage /><LinkedInConnectionDialog open onOpenChange={() => {}} status={null} onSaved={() => {}} /></LanguageProvider>)
  fireEvent.change(screen.getByLabelText('登录邮箱'), { target: { value: 'person@example.com' } })
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'unchanged-input' } })
  fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
  fireEvent.click(screen.getByText('English'))
  const message = '无法连接 LinkedIn 服务，请确认服务正在运行后重试。'
  await act(async () => {
    if (kind === 'network') reject(new TypeError('Failed to fetch'))
    else resolve(Response.json({ ok: false, error: { message } }))
  })
  expect(toast.error).toHaveBeenCalledWith('LinkedIn connection test failed', { description: kind === 'network'
    ? 'Could not connect to the LinkedIn service. Check that it is running and try again.' : message })
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string)).toEqual({ email: 'person@example.com', password: 'unchanged-input' })
})
