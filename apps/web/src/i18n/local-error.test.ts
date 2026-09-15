import { afterEach, expect, it, vi } from 'vitest'
import { getGrowthSuggestions } from '@/lib/growth/client'
import { listCampaigns } from '@/lib/campaigns/client'
import { listEmailProviderPresets } from '@/lib/email/client'
import { listLiveConversations } from '@/lib/email/inbox-client'
import { getLinkedInStatus } from '@/lib/linkedin/client'
import { listWhatsAppAccounts } from '@/lib/whatsapp/client'
import { getAutomationSettings, setInboxAutonomousReply } from '@/lib/settings/automation-client'
import { composerAssetToFile, listComposerAssets, type ComposerAssetDto } from '@/lib/email/composer-assets-client'
import { localErrorMessage, getLocalErrorCopy } from './local-error'
import { translate } from './translate'

const en = (key: string, vars?: Record<string, string | number>) => translate('en', key, vars)
const zh = (key: string, vars?: Record<string, string | number>) => translate('zh', key, vars)
const clients = [
  { name: 'growth', run: () => getGrowthSuggestions(), message: '无法连接增长建议服务，请稍后重试。' },
  { name: 'campaigns', run: () => listCampaigns(), message: '无法连接开发任务服务，请确认服务正在运行后重试。' },
  { name: 'email', run: () => listEmailProviderPresets(), message: '无法连接邮件服务，请确认服务正在运行后重试。' },
  { name: 'inbox', run: () => listLiveConversations(), message: '无法连接邮件服务，请确认服务正在运行后重试。' },
  { name: 'LinkedIn', run: () => getLinkedInStatus(), message: '无法连接 LinkedIn 服务，请确认服务正在运行后重试。' },
]
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it.each(clients)('translates only the $name client fallback while preserving its public error shape', async ({ run, message }) => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network') }))
  const result = await run()
  if (result.ok) throw new Error('Expected the client error branch')
  const serialized = JSON.stringify(result)
  expect(result.error?.message).toBe(message)
  expect(localErrorMessage(result.error, zh)).toBe(message)
  expect(localErrorMessage(result.error, en)).not.toMatch(/[\p{Script=Han}]/u)
  expect(getLocalErrorCopy(result.error)).toBeDefined()
  expect(JSON.stringify(result)).toBe(serialized)
  expect(serialized).not.toContain('settings.')
})

it.each(clients)('preserves identical and empty API text for $name', async ({ run, message }) => {
  for (const text of [message, '客户返回的内容', '']) {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: false, suggestions: [], error: { message: text } })))
    const result = await run()
    if (result.ok) throw new Error('Expected an API error')
    expect(localErrorMessage(result.error, en, 'fallback')).toBe(text)
    expect(localErrorMessage(result.error, zh, 'fallback')).toBe(text)
    expect(getLocalErrorCopy(result.error)).toBeUndefined()
  }
})

it.each([
  { run: () => getGrowthSuggestions(), message: '增长建议接口返回了无法识别的响应。' },
  { run: () => listCampaigns(), message: '开发任务接口返回了无法识别的响应。' },
  { run: () => listEmailProviderPresets(), message: '邮件接口返回了无法识别的响应。' },
  { run: () => listComposerAssets(), message: '资产接口返回了非 JSON 响应。' },
])('retains and translates local malformed-response copy: $message', async ({ run, message }) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('invalid json')))
  const result = await run()
  if (result.ok) throw new Error('Expected malformed response')
  expect(result.error?.message).toBe(message)
  expect(localErrorMessage(result.error, zh)).toBe(message)
  expect(localErrorMessage(result.error, en)).not.toMatch(/[\p{Script=Han}]/u)
})

it.each([
  ['forbidden', 403, '您无权执行此 WhatsApp 操作。'],
  ['rate_limited', 429, 'WhatsApp 发送频率或额度已达上限，请稍后重试。'],
  ['not_found', 404, '未找到 WhatsApp 账号。'],
  ['invalid_request', 400, 'WhatsApp 请求内容无效。'],
  ['method_not_allowed', 405, '不支持此 WhatsApp 操作。'],
  ['unknown', 503, 'WhatsApp 服务暂时不可用，请稍后重试。'],
] as const)('preserves the existing WhatsApp %s projection and translates its local display', async (code, status, message) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: false, error: { code, message: 'private provider details' } }, { status })))
  const result = await listWhatsAppAccounts()
  if (result.ok) throw new Error('Expected WhatsApp error')
  expect(result.error?.message).toBe(message)
  expect(localErrorMessage(result.error, zh)).toBe(message)
  expect(localErrorMessage(result.error, en)).not.toMatch(/[\p{Script=Han}]/u)
})

it.each([
  { run: () => getAutomationSettings(), message: '请求失败（503）', method: undefined },
  { run: () => setInboxAutonomousReply(true), message: '保存失败（503）', method: 'PUT' },
])('translates the automation fallback $message without changing requests or source errors', async ({ run, message, method }) => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({}, { status: 503 }))
  vi.stubGlobal('fetch', fetcher)
  const result = await run()
  expect(localErrorMessage(result.error, zh)).toBe(message)
  expect(localErrorMessage(result.error, en)).not.toMatch(/[\p{Script=Han}]/u)
  expect(fetcher.mock.calls[0][1]?.method).toBe(method)
  if (method) expect(fetcher.mock.calls[0][1]?.body).toBe('{"inboxAutonomousReply":true}')
  for (const source of [message, '']) {
    fetcher.mockResolvedValueOnce(Response.json({ error: { message: source } }, { status: 503 }))
    expect(localErrorMessage((await run()).error, en, 'fallback')).toBe(source)
  }
  fetcher.mockRejectedValueOnce(new Error('无法连接设置服务。'))
  expect(localErrorMessage((await run()).error, en)).toBe('无法连接设置服务。')
  fetcher.mockRejectedValueOnce(null)
  expect(localErrorMessage((await run()).error, en)).toBe('Could not connect to the settings service.')
})

it('translates only locally created asset errors, preserving raw thrown errors and filenames', async () => {
  const asset = { contentPath: '/asset', size: 3, filename: '产品资料.pdf', mimeType: 'application/pdf', createdAt: '2026-09-09' } as ComposerAssetDto
  const fetcher = vi.fn(async () => new Response('missing', { status: 404 }))
  vi.stubGlobal('fetch', fetcher)
  const local = await composerAssetToFile(asset).catch((error: Error) => error)
  expect(local).toBeInstanceOf(Error)
  expect(localErrorMessage(local as Error, zh)).toBe('无法读取资产（HTTP 404）')
  expect(localErrorMessage(local as Error, en)).toBe('Could not read the asset (HTTP 404)')
  const source = new Error('无法读取资产（HTTP 404）')
  fetcher.mockRejectedValueOnce(source)
  await expect(composerAssetToFile(asset)).rejects.toBe(source)
  expect(localErrorMessage(source, en)).toBe(source.message)
  fetcher.mockResolvedValueOnce(new Response('x'))
  const mismatch = await composerAssetToFile(asset).catch((error: Error) => error)
  expect(localErrorMessage(mismatch as Error, en)).toBe('The asset size check failed.')
  fetcher.mockResolvedValueOnce(new Response('pdf'))
  expect((await composerAssetToFile(asset)).name).toBe('产品资料.pdf')
})
