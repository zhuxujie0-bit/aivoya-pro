// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import Inbox from '@/pages/Inbox'
import type { LiveConversationDto } from '@/lib/email/inbox-client'

vi.mock('framer-motion', async () => {
  const React = await import('react')
  const Motion = new Proxy({}, {
    get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ['initial', 'animate', 'exit', 'transition', 'whileInView', 'viewport', 'layout']) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  })
  return { AnimatePresence: ({ children }: { children: React.ReactNode }) => children, motion: Motion }
})

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}))

beforeEach(() => vi.stubEnv('VITE_API_BASE_URL', ''))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('WhatsApp Unibox', () => {
  it('submits a WhatsApp reply through the persisted conversation route and waits for refreshed state', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path === '/api/v1/conversations' && init?.method === 'GET') {
        return json({ ok: true, conversations: [conversation({ channel: 'whatsapp' })] })
      }
      if (path === '/api/v1/conversations/conversation-1/reply' && init?.method === 'POST') {
        return json({
          ok: true,
          channel: 'whatsapp',
          status: 'queued',
          receipt: { jobId: 'job-1', jobStatus: 'pending', conversationId: 'conversation-1', messageId: 'message-2', messageStatus: 'pending' },
        })
      }
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal('fetch', fetch)

    render(<MemoryRouter><Inbox /></MemoryRouter>)

    await screen.findByText('WhatsApp Buyer')
    fireEvent.click(screen.getByRole('button', { name: /AI 辅助模式/ }))
    fireEvent.change(screen.getByPlaceholderText(/输入回复/), { target: { value: 'WhatsApp reply' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      '/api/v1/conversations/conversation-1/reply',
      expect.objectContaining({ method: 'POST' }),
    ))
    await waitFor(() => expect(fetch.mock.calls.filter(([path, init]) => path === '/api/v1/conversations' && (init as RequestInit).method === 'GET')).toHaveLength(2))
    expect(screen.queryByText('WhatsApp reply')).toBeNull()
  }, 15_000)

  it('keeps the email reply flow and appends the accepted email reply locally', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path === '/api/v1/conversations' && init?.method === 'GET') {
        return json({ ok: true, conversations: [conversation({ channel: 'email', customerHandle: 'buyer@example.com' })] })
      }
      if (path === '/api/v1/conversations/conversation-1/reply' && init?.method === 'POST') {
        return json({ ok: true, channel: 'email', status: 'sent', summary: { sent: 1, skipped: 0, failed: 0, duplicate: false } })
      }
      throw new Error(`Unexpected request: ${path}`)
    })
    vi.stubGlobal('fetch', fetch)

    render(<MemoryRouter><Inbox /></MemoryRouter>)

    await screen.findByText('WhatsApp Buyer')
    fireEvent.click(screen.getByRole('button', { name: /AI 辅助模式/ }))
    fireEvent.change(screen.getByPlaceholderText(/输入回复/), { target: { value: 'Email reply' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await screen.findByText('Email reply')
    expect(fetch).toHaveBeenCalledWith('/api/v1/conversations/conversation-1/reply', expect.objectContaining({ method: 'POST' }))
  })

  it('makes the entire reply composer and AI draft controls read-only when the server marks a conversation read-only', async () => {
    vi.stubGlobal('fetch', async () => json({ ok: true, conversations: [conversation({
      canReply: false,
      draft: { paragraphs: ['Please send the catalog.'], evidence: [] },
    })] }))

    render(<MemoryRouter><Inbox /></MemoryRouter>)

    await screen.findByText('WhatsApp Buyer')
    expect((screen.getByPlaceholderText(/输入回复/) as HTMLTextAreaElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /执笔 Agent 建议回复/ }))
    expect((screen.getByRole('button', { name: '重新生成' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '采用并发送' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '编辑后发送' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '忽略' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '正式' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByText('此会话仅管理员可查看，暂不可回复。')).not.toBeNull()
  })
})

function conversation(overrides: Partial<LiveConversationDto> = {}): LiveConversationDto {
  return {
    id: 'conversation-1',
    externalThreadId: 'chat-1',
    channel: 'whatsapp',
    status: 'open',
    channelAccountId: 'account-1',
    ownerUserId: 'sales-1',
    canReply: true,
    subject: '',
    customerName: 'WhatsApp Buyer',
    customerCompany: 'Buyer Co',
    customerHandle: '+447700900123',
    intent: '一般沟通',
    language: 'English',
    preview: 'Can you share your catalog?',
    unread: 1,
    aiNote: '',
    confidence: 0.4,
    lastMessageAt: '2026-07-29T09:00:00.000Z',
    draft: null,
    messages: [{ id: 'incoming-1', direction: 'incoming', text: 'Can you share your catalog?', status: 'received', createdAt: '2026-07-29T09:00:00.000Z' }],
    customer: { company: 'Buyer Co', country: 'United Kingdom', city: 'London', contactName: 'WhatsApp Buyer', contactTitle: 'Buyer', stage: 'qualified', scores: {} },
    ...overrides,
  }
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
}
