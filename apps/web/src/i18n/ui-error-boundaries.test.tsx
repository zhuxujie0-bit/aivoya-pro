// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { LanguageProvider, useLanguage } from './LanguageProvider'
import { translate } from './translate'
import { RecentInquiries } from '@/components/pages/dashboard/RecentInquiries'
import { CampaignPerformance } from '@/components/pages/analytics/CampaignPerformance'
import { ComposerAssetPicker } from '@/components/pages/inbox/ComposerAssetPicker'
import { ComplianceSection } from '@/components/pages/settings/ComplianceSection'
import { BrandSection } from '@/components/pages/settings/BrandSection'
import { EmailConnectionDialog } from '@/components/pages/settings/EmailConnectionDialog'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
function SwitchLanguage() {
  const { locale, setLocale } = useLanguage()
  return <button onClick={() => setLocale(locale === 'en' ? 'zh' : 'en')}>Switch language</button>
}
function deferred() {
  let resolve!: (value: Response) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<Response>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('aivoya_locale', 'en')
  vi.clearAllMocks()
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it.each([
  { name: 'recent inquiries', element: <RecentInquiries />, zh: '无法连接邮件服务，请确认服务正在运行后重试。', en: 'Could not connect to the email service. Check that it is running and try again.', malformed: false },
  { name: 'campaign analytics', element: <CampaignPerformance rangeDays={30} />, zh: '无法连接开发任务服务，请确认服务正在运行后重试。', en: 'Couldn’t connect to the development task service. Confirm it is running and try again.', malformed: false },
  { name: 'composer asset picker', element: <ComposerAssetPicker open onClose={() => {}} onSelect={() => {}} onPickLocal={() => {}} />, zh: '资产接口返回了非 JSON 响应。', en: 'The asset service returned an invalid response.', malformed: true },
])('keeps $name local error copy reactive while preserving source API copy and fetch count', async ({ element, zh, en, malformed }) => {
  const fetcher = vi.fn(async () => {
    if (malformed) return new Response('invalid json')
    throw new TypeError('Failed to fetch')
  })
  vi.stubGlobal('fetch', fetcher)
  const view = render(<LanguageProvider><SwitchLanguage /><MemoryRouter>{element}</MemoryRouter></LanguageProvider>)
  expect(await screen.findByText(en)).toBeTruthy()
  fireEvent.click(screen.getByText('Switch language'))
  expect(screen.getByText(zh)).toBeTruthy()
  expect(fetcher).toHaveBeenCalledTimes(1)
  view.unmount()
  localStorage.setItem('aivoya_locale', 'en')
  fetcher.mockImplementation(async () => Response.json({ ok: false, error: { message: zh } }))
  render(<LanguageProvider><MemoryRouter>{element}</MemoryRouter></LanguageProvider>)
  expect(await screen.findByText(zh)).toBeTruthy()
})

it('uses the active locale after an automation save and preserves its PUT payload', async () => {
  localStorage.setItem('aivoya_locale', 'zh')
  const pending = deferred()
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => init?.method === 'PUT'
    ? pending.promise : Response.json({ ok: true, inboxAutonomousReply: false }))
  vi.stubGlobal('fetch', fetcher)
  render(<LanguageProvider><SwitchLanguage /><ComplianceSection /></LanguageProvider>)
  await waitFor(() => expect(screen.getAllByRole('switch')[0]).toHaveProperty('disabled', false))
  fireEvent.click(screen.getAllByRole('switch')[0])
  fireEvent.click(screen.getByText('Switch language'))
  await act(async () => pending.resolve(Response.json({}, { status: 503 })))
  expect(toast.error).toHaveBeenCalledWith(translate('en', 'settings.compliance.notSaved'), { description: 'Could not save (503)' })
  const mutation = fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT')
  expect(mutation).toHaveLength(1)
  expect(mutation[0][1]?.body).toBe('{"inboxAutonomousReply":true}')
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('uses the active locale for brand save completion and keeps company text unchanged', async () => {
  localStorage.setItem('aivoya_locale', 'zh')
  const pending = deferred()
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => init?.method === 'PATCH' ? pending.promise : Response.json(null))
  vi.stubGlobal('fetch', fetcher)
  render(<LanguageProvider><SwitchLanguage /><BrandSection /></LanguageProvider>)
  fireEvent.change(await screen.findByLabelText('公司名称'), { target: { value: '客户公司' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  fireEvent.click(screen.getByText('Switch language'))
  await act(async () => pending.resolve(Response.json({ version: 1, companyName: '客户公司', nameEn: '', site: '', business: '', address: '', signature: '' })))
  expect(toast.success).toHaveBeenCalledWith(translate('en', 'settings.brand.saved'), { description: translate('en', 'settings.brand.savedCompanyDescription') })
  expect(screen.getByDisplayValue('客户公司')).toBeTruthy()
  const mutation = fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH')
  expect(mutation).toHaveLength(1)
  expect(JSON.parse(String(mutation[0][1]?.body)).companyName).toBe('客户公司')
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it.each([
  ['测试连接', 'settings.email.testFailed'], ['保存并启用', 'settings.email.saveFailed'],
] as const)('uses the active locale after email %s completes', async (action, title) => {
  localStorage.setItem('aivoya_locale', 'zh')
  const pending = deferred()
  const provider = { id: 'alibaba-mail', label: '阿里企业邮箱', instructions: '需在阿里企业邮箱后台开启 SMTP/IMAP，并生成客户端授权码。', authMode: 'app-password', status: 'supported', smtp: { host: 'smtp.qiye.aliyun.com', port: 465, security: 'ssl' }, imap: { host: 'imap.qiye.aliyun.com', port: 993 }, dailyLimit: 40, minDelayMinutes: 6 }
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => init?.method === 'POST' ? pending.promise : Response.json({ ok: true, providers: [provider] }))
  vi.stubGlobal('fetch', fetcher)
  render(<LanguageProvider><SwitchLanguage /><EmailConnectionDialog open onOpenChange={() => {}} onSaved={() => {}} connection={null} /></LanguageProvider>)
  fireEvent.click(await screen.findByRole('button', { name: action }))
  fireEvent.click(screen.getByText('Switch language'))
  expect(screen.getByText('Enable SMTP/IMAP in Alibaba Enterprise Mail and create an app authorization code.')).toBeTruthy()
  await act(async () => pending.reject(new TypeError('Failed to fetch')))
  expect(toast.error).toHaveBeenCalledWith(translate('en', title), { description: 'Could not connect to the email service. Check that it is running and try again.' })
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body)).providerId).toBe('alibaba-mail')
})
