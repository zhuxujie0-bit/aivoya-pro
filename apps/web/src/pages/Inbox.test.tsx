// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import Inbox from './Inbox'
import type { LiveConversationDto } from '@/lib/email/inbox-client'

const emailApi = vi.hoisted(() => ({
  generateConversationDraft: vi.fn(),
  listLiveConversations: vi.fn(),
}))

const crmApi = vi.hoisted(() => ({
  assignLeadOwner: vi.fn(),
  createQuoteTask: vi.fn(),
  createWorkspaceMember: vi.fn(),
  getCustomer360: vi.fn(),
  listWorkspaceMembers: vi.fn(),
  rescoreLead: vi.fn(),
}))

vi.mock('@/lib/email/inbox-client', () => emailApi)
vi.mock('@/lib/crm/client', () => crmApi)

beforeEach(() => {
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
  window.IntersectionObserver = class {
    readonly root = null
    readonly rootMargin = '0px'
    readonly thresholds = [0]
    disconnect() {}
    observe() {}
    takeRecords(): IntersectionObserverEntry[] { return [] }
    unobserve() {}
  }
  window.scrollTo = vi.fn()
  emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: [] })
  emailApi.generateConversationDraft.mockResolvedValue({
    ok: true,
    draft: {
      intent: '要资料',
      confidence: 0.99,
      language: 'English',
      aiNote: 'Updated note.',
      paragraphs: ['Updated draft.'],
      evidence: [],
    },
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Unibox nested scrolling', () => {
  it('prevents global smooth scrolling from swallowing trackpad input', () => {
    const markup = renderToStaticMarkup(
      <MemoryRouter>
        <Inbox />
      </MemoryRouter>,
    )

    expect(markup).toContain('data-lenis-prevent')
  })

  it('keeps all three local scroll regions inside the Lenis boundary', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: [conversation()] })
    const { container } = renderInbox()

    await screen.findByText('预测成交概率')
    const boundary = container.querySelector('[data-lenis-prevent]')
    const localRegions = boundary?.querySelectorAll('.overflow-y-auto')

    expect(boundary).not.toBeNull()
    expect(localRegions).toHaveLength(3)
    localRegions?.forEach((region) => {
      expect(boundary?.contains(region)).toBe(true)
      const wheel = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        deltaY: 80,
      })
      region.dispatchEvent(wheel)
      expect(wheel.defaultPrevented).toBe(false)
    })
  })
})

describe('Unibox UI preservation', () => {
  it('preserves the existing visible header controls and their order', () => {
    const { container } = renderInbox()
    const header = container.querySelector('h3')?.parentElement
    const controls = header
      ? Array.from(header.querySelectorAll('button')).map((control) =>
          control.getAttribute('aria-label') || control.getAttribute('title') || control.textContent?.trim())
      : []

    expect(within(header!).getByText('统一回复')).toBeTruthy()
    expect(controls).toEqual([
      '全部',
      'Email',
      'LinkedIn',
      'WhatsApp',
      '仅未读',
      '批量分配',
      'AI 辅助模式 · 开',
    ])
  })

  it('preserves the attachment and image composer interaction', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: [conversation()] })
    const user = userEvent.setup()
    const { container } = renderInbox()
    await screen.findByText('预测成交概率')

    const documentInput = container.querySelector<HTMLInputElement>('input[type="file"][accept*=".pdf"]')
    const imageInput = container.querySelector<HTMLInputElement>('input[type="file"][accept*="image/png"]')
    expect(documentInput).not.toBeNull()
    expect(imageInput).not.toBeNull()

    await user.upload(documentInput!, new File(['quote'], 'quote.pdf', { type: 'application/pdf' }))
    await user.upload(imageInput!, new File(['photo'], 'photo.png', { type: 'image/png' }))

    const selection = screen.getByLabelText('已选择附件')
    expect(within(selection).getByText('quote.pdf')).toBeTruthy()
    expect(within(selection).getByText('photo.png')).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '发送' }).disabled).toBe(false)

    await user.click(within(selection).getByRole('button', { name: '移除附件 quote.pdf' }))
    expect(within(selection).queryByText('quote.pdf')).toBeNull()
    expect(within(selection).getByText('photo.png')).toBeTruthy()
  })

  it('leaves CRM mutations without required inputs unwired and never reports false success', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: [conversation()] })
    const success = vi.spyOn(toast, 'success')
    const user = userEvent.setup()
    renderInbox()
    await screen.findByText('预测成交概率')

    await user.click(screen.getByRole('button', { name: '创建报价任务' }))
    await user.click(screen.getByRole('button', { name: '移交同事' }))
    await user.click(screen.getByRole('button', { name: '批量分配' }))
    await user.click(await screen.findByText('分配给 李婷 · 欧洲区'))
    await user.click(screen.getByRole('button', { name: '分配会话' }))
    await user.click(await screen.findByText('分配给 陈曦 · 亚太区'))

    expect(crmApi.createQuoteTask).not.toHaveBeenCalled()
    expect(crmApi.assignLeadOwner).not.toHaveBeenCalled()
    expect(success).not.toHaveBeenCalled()
  })
})

describe('Unibox AI suggestion disclosure', () => {
  it('keeps an existing suggestion collapsed by default and exposes its controls after expansion', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ conversations: [conversation()], ok: true })
    const user = userEvent.setup()
    renderInbox()

    await screen.findByText('预测成交概率')
    expect(screen.queryByRole('button', { name: '采用并发送' })).toBeNull()

    const toggle = screen.getByRole('button', { name: /执笔 Agent 建议回复/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await user.click(toggle)

    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(await screen.findByText('I can share the catalog.')).toBeTruthy()
    expect(screen.getByRole('button', { name: '采用并发送' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '编辑后发送' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '忽略' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '重新生成' })).toBeTruthy()
  })

  it('stores expansion independently for each conversation', async () => {
    emailApi.listLiveConversations.mockResolvedValue({
      conversations: [conversation(), conversation({
        id: 'conversation-2',
        externalThreadId: 'thread-2',
        customerName: 'Ada',
        customerCompany: 'Example',
        customerHandle: 'ada@example.com',
        customer: {
          company: 'Example',
          country: 'United States',
          city: 'New York',
          contactName: 'Ada',
          contactTitle: 'Buyer',
          stage: 'qualified',
          scores: { credibility: 80, maturity: 70, priority: 90 },
        },
      })],
      ok: true,
    })
    const user = userEvent.setup()
    renderInbox()

    await screen.findByText('预测成交概率')
    const firstToggle = screen.getByRole('button', { name: /执笔 Agent 建议回复/ })
    await user.click(firstToggle)
    expect(firstToggle.getAttribute('aria-expanded')).toBe('true')

    await user.click(screen.getByRole('button', { name: /Ada · Example/ }))
    const secondToggle = screen.getByRole('button', { name: /执笔 Agent 建议回复/ })
    expect(secondToggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('button', { name: '采用并发送' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: /Postmaster · SZYQAI/ }))
    expect(screen.getByRole('button', { name: /执笔 Agent 建议回复/ }).getAttribute('aria-expanded')).toBe('true')
  })
})
describe('Unibox accurate live data', () => {
  it('shows pending score data and uncalibrated conversion without numeric zero', async () => {
    emailApi.listLiveConversations.mockResolvedValue({
      ok: true,
      conversations: [conversation({
        credibilityScore: null,
        maturityScore: null,
        priorityScore: null,
        conversionProbability: null,
        conversionState: 'uncalibrated',
      })],
    })
    renderInbox()

    await screen.findByText('预测成交概率')
    const panel = screen.getByText('三维评分').parentElement!
    expect(within(panel).getAllByText('—')).toHaveLength(3)
    expect(screen.getByText('证据不足')).toBeTruthy()
    expect(within(panel).queryByText('0')).toBeNull()
  })

  it('does not replace calibrated conversion probability with generated-draft confidence', async () => {
    emailApi.listLiveConversations.mockResolvedValue({
      ok: true,
      conversations: [conversation({
        confidence: 0.12,
        conversionProbability: 0.31,
        conversionState: 'calibrated',
        draft: null,
      })],
    })
    const user = userEvent.setup()
    renderInbox()

    await screen.findByText('31%')
    await user.click(screen.getByRole('button', { name: /生成 AI 建议回复/ }))
    await waitFor(() => expect(emailApi.generateConversationDraft).toHaveBeenCalledWith('conversation-1'))

    expect(screen.getByText('31%')).toBeTruthy()
    expect(screen.queryByText('99%')).toBeNull()
  })
})

function renderInbox() {
  return render(
    <MemoryRouter>
      <Inbox />
    </MemoryRouter>,
  )
}

function conversation(overrides: Partial<LiveConversationDto> = {}): LiveConversationDto {
  return {
    id: 'conversation-1',
    externalThreadId: 'thread-1',
    subject: 'Catalog request',
    customerName: 'Postmaster',
    customerCompany: 'SZYQAI',
    customerHandle: 'postmaster@szyqai.com',
    intent: '要资料',
    language: 'English',
    preview: 'Please send the catalog.',
    unread: 1,
    aiNote: 'Catalog requested.',
    confidence: 0.9,
    salesCategory: 'qualified_prospect',
    salesClassificationConfidence: 0.88,
    leadId: 'lead-1',
    credibilityScore: 80,
    maturityScore: 70,
    priorityScore: 90,
    conversionProbability: null,
    conversionState: 'uncalibrated',
    scoreUpdatedAt: '2026-07-29T08:30:00.000Z',
    lastMessageAt: '2026-07-29T09:00:00.000Z',
    draft: {
      paragraphs: ['I can share the catalog.'],
      evidence: [],
    },
    messages: [
      {
        id: 'incoming-1',
        direction: 'incoming',
        text: 'Please send the catalog.',
        createdAt: '2026-07-29T08:00:00.000Z',
        attachments: [],
      },
    ],
    customer: {
      company: 'SZYQAI',
      country: 'China',
      city: 'Shenzhen',
      contactName: 'Postmaster',
      contactTitle: 'Administrator',
      stage: 'qualified',
      scores: { credibility: 80, maturity: 70, priority: 90 },
    },
    ...overrides,
  }
}
