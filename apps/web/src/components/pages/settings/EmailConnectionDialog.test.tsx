// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { EmailConnectionDialog } from './EmailConnectionDialog'

vi.mock('@/components/ui/select', () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (value: string) => void; children: React.ReactNode }) => (
    <select aria-label="邮箱类型" value={value} onChange={(event) => onValueChange(event.target.value)}>{children}</select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => <option value={value}>{children}</option>,
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

beforeEach(() => vi.stubEnv('VITE_API_BASE_URL', ''))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('EmailConnectionDialog', () => {
  it('drives provider instructions, custom fields, and unsupported state from the server matrix', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/v1/channel-accounts/providers' && init?.method === 'GET') {
        return json({ ok: true, providers: providers() })
      }
      throw new Error(`Unexpected request: ${String(input)}`)
    })
    vi.stubGlobal('fetch', fetch)

    render(<EmailConnectionDialog open onOpenChange={() => undefined} connection={null} onSaved={() => undefined} />)

    expect(await screen.findByText('需在阿里企业邮箱后台开启 SMTP/IMAP，并生成客户端授权码。')).not.toBeNull()
    expect(fetch).toHaveBeenCalledWith('/api/v1/channel-accounts/providers', expect.objectContaining({ method: 'GET' }))
    expect(screen.queryByLabelText('SMTP 服务器')).toBeNull()

    fireEvent.change(screen.getByRole('combobox', { name: '邮箱类型' }), { target: { value: 'custom-smtp' } })
    expect(screen.queryByLabelText('SMTP 服务器')).not.toBeNull()
    expect(screen.queryByLabelText('SMTP 安全模式')).not.toBeNull()
    expect(screen.queryByLabelText('IMAP 服务器（可选）')).not.toBeNull()
    expect(screen.queryByLabelText('IMAP 端口（可选）')).not.toBeNull()

    fireEvent.change(screen.getByRole('combobox', { name: '邮箱类型' }), { target: { value: 'outlook' } })
    expect(screen.queryByText('暂不支持，需 OAuth；当前版本不提供 Microsoft 365 OAuth 接入。')).not.toBeNull()
    expect((screen.getByRole('button', { name: '测试连接' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '保存并启用' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

function providers() {
  const common = { authMode: 'app-password', status: 'supported', dailyLimit: 40, minDelayMinutes: 6 }
  return [
    { ...common, id: 'alibaba-mail', label: '阿里企业邮箱', smtp: { host: 'smtp.qiye.aliyun.com', port: 465, security: 'ssl' }, imap: { host: 'imap.qiye.aliyun.com', port: 993 }, instructions: '需在阿里企业邮箱后台开启 SMTP/IMAP，并生成客户端授权码。' },
    { ...common, id: 'tencent-exmail', label: '腾讯企业邮', smtp: { host: 'smtp.exmail.qq.com', port: 465, security: 'ssl' }, imap: { host: 'imap.exmail.qq.com', port: 993 }, instructions: '需开启 SMTP/IMAP。' },
    { ...common, id: 'netease-mail', label: '网易企业邮箱', smtp: { host: 'smtp.qiye.163.com', port: 465, security: 'ssl' }, imap: { host: 'imap.qiye.163.com', port: 993 }, instructions: '需开启 SMTP/IMAP。' },
    { ...common, id: 'gmail', label: 'Gmail SMTP', smtp: { host: 'smtp.gmail.com', port: 465, security: 'ssl' }, imap: { host: 'imap.gmail.com', port: 993 }, instructions: '需开启两步验证。' },
    { ...common, id: 'outlook', label: 'Outlook / Microsoft 365', status: 'unsupported', smtp: { host: 'smtp.office365.com', port: 587, security: 'starttls' }, imap: { host: 'outlook.office365.com', port: 993 }, instructions: '暂不支持，需 OAuth；当前版本不提供 Microsoft 365 OAuth 接入。' },
    { ...common, id: 'custom-smtp', label: '自定义 SMTP', smtp: { host: '', port: 465, security: 'ssl' }, imap: { host: '', port: null }, instructions: '填写服务商提供的 SMTP 参数；IMAP 可留空以关闭收信同步。' },
  ]
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
}
