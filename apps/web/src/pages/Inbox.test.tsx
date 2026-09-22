// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, useLocation } from 'react-router'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import Inbox from './Inbox'
import type { AutonomousReplyRunDto, LiveConversationDto } from '@/lib/email/inbox-client'

const emailApi = vi.hoisted(() => ({
  generateConversationDraft: vi.fn(),
  listAutonomousReplyRuns: vi.fn(),
  listLiveConversations: vi.fn(),
  setConversationState: vi.fn(),
  translateConversationMessage: vi.fn(),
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
  emailApi.listAutonomousReplyRuns.mockResolvedValue({ ok: true, runs: [] })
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
  emailApi.setConversationState.mockResolvedValue({
    ok: true,
    state: { starred: false, read: true, archived: false },
  })
  emailApi.translateConversationMessage.mockResolvedValue({
    ok: true,
    translation: {
      messageId: 'incoming-1',
      translatedText: '请发送产品目录。',
      translatedLanguage: 'zh-CN',
      translatedAt: '2026-09-03T09:00:00.000Z',
      cached: false,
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

describe('Unibox polling', () => {
  it('skips a poll tick while the previous fetch is still in flight', async () => {
    vi.useFakeTimers()
    try {
      // 生产实测：这一趟要 4 秒，而轮询间隔是 15 秒。取数一旦慢过间隔，
      // 没有守卫的定时器会不停叠加请求，把「慢」放大成「不可用」。
      let settle: (() => void) | null = null
      emailApi.listLiveConversations.mockImplementation(
        () => new Promise((resolve) => {
          settle = () => resolve({ ok: true, conversations: [] })
        }),
      )

      renderInbox()
      await vi.advanceTimersByTimeAsync(0)
      expect(emailApi.listLiveConversations).toHaveBeenCalledTimes(1)

      // 首趟还没返回，连跳三拍——一个新请求都不该发出。
      await vi.advanceTimersByTimeAsync(45_000)
      expect(emailApi.listLiveConversations).toHaveBeenCalledTimes(1)

      settle?.()
      await vi.advanceTimersByTimeAsync(0)
      // 首趟落地后，下一拍照常发。
      await vi.advanceTimersByTimeAsync(15_000)
      expect(emailApi.listLiveConversations).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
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
    // V1 仅邮件：渠道筛选（全部/LinkedIn/WhatsApp）已移除、邮件为静态标识（非按钮）；批量分配已下线。
    expect(controls).toEqual([
      '仅未读',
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
  it('shows the channel handle consistently in the list, header, and customer panel', async () => {
    emailApi.listLiveConversations.mockResolvedValue({
      ok: true,
      conversations: [
        conversation({ customerHandle: 'buyer@example.com' }),
        conversation({
          id: 'conversation-whatsapp',
          channel: 'whatsapp',
          customerName: 'WhatsApp Buyer',
          customerCompany: 'WhatsApp Co',
          customerHandle: '+447700900123',
          leadId: 'lead-whatsapp',
          customer: { company: 'WhatsApp Co', country: 'United Kingdom', city: 'London', contactName: 'WhatsApp Buyer', contactTitle: 'Buyer', stage: 'qualified', scores: {} },
        }),
        conversation({
          id: 'conversation-linkedin',
          channel: 'linkedin',
          customerName: 'LinkedIn Buyer',
          customerCompany: 'LinkedIn Co',
          customerHandle: 'linkedin.com/in/linkedin-buyer',
          leadId: 'lead-linkedin',
          customer: { company: 'LinkedIn Co', country: 'United States', city: 'Detroit', contactName: 'LinkedIn Buyer', contactTitle: 'Buyer', stage: 'qualified', scores: {} },
        }),
      ],
    })
    const user = userEvent.setup()
    renderInbox()

    await screen.findByText('来自 Email · buyer@example.com')
    expect(screen.getAllByText('buyer@example.com')).toHaveLength(2)

    await user.click(screen.getByRole('button', { name: /WhatsApp Buyer · WhatsApp Co/ }))
    await screen.findByText('来自 WhatsApp · +447700900123')
    expect(screen.getAllByText('+447700900123')).toHaveLength(2)

    await user.click(screen.getByRole('button', { name: /LinkedIn Buyer · LinkedIn Co/ }))
    await screen.findByText('来自 LinkedIn · linkedin.com/in/linkedin-buyer')
    expect(screen.getAllByText('linkedin.com/in/linkedin-buyer')).toHaveLength(2)
  })

  it('uses the real lead id for the customer-360 entry and the send payload', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: [conversation()] })
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      channel: 'email',
      status: 'sent',
      summary: { sent: 1, skipped: 0, failed: 0, duplicate: false },
    }), { headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchSpy)
    const user = userEvent.setup()
    renderInbox()

    await screen.findByText('来自 Email · postmaster@szyqai.com')
    await user.click(screen.getByRole('button', { name: '查看客户信息' }))
    expect(screen.getByTestId('location').textContent).toBe('/leads?leadId=lead-1')

    await user.click(screen.getByRole('button', { name: /AI 辅助模式/ }))
    await user.type(screen.getByPlaceholderText(/输入回复/), 'Reply with the real lead')
    await user.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce())
    const [path, init] = fetchSpy.mock.calls[0]
    expect(path).toBe('/api/v1/conversations/conversation-1/reply')
    expect(JSON.parse(String(init?.body))).toMatchObject({
      recipients: [{ leadId: 'lead-1', email: 'postmaster@szyqai.com' }],
    })
    await waitFor(() => expect(emailApi.setConversationState).toHaveBeenCalledWith('conversation-1', { read: true }))
  })

  it('disables the customer-360 entry when the conversation has no linked lead', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: [conversation({ leadId: null })] })
    renderInbox()

    const panelEntry = await screen.findByRole<HTMLButtonElement>('button', { name: '查看客户信息' })
    expect(panelEntry.disabled).toBe(true)
    expect(panelEntry.title).toBe('尚未关联线索')
  })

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

  it('lets the server reject a missing stored email and shows the stable recipient message', async () => {
    emailApi.listLiveConversations.mockResolvedValue({
      ok: true,
      conversations: [conversation({ customerHandle: 'missing-email' })],
    })
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      ok: false,
      error: { code: 'conversation_recipient_missing', message: '该会话没有可用邮箱' },
    }), { status: 400, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchSpy)
    const errorToast = vi.spyOn(toast, 'error')
    const user = userEvent.setup()
    renderInbox()

    await screen.findByText('来自 Email · missing-email')
    await user.click(screen.getByRole('button', { name: /AI 辅助模式/ }))
    await user.type(screen.getByPlaceholderText(/输入回复/), 'Reply')
    await user.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce())
    expect(errorToast).toHaveBeenCalledWith('该会话没有可用邮箱', expect.any(Object))
  })

  it('shows translated text only after translation succeeds', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: [conversation()] })
    const user = userEvent.setup()
    renderInbox()

    await screen.findAllByText('Please send the catalog.')
    await user.click(screen.getByRole('button', { name: '切换为中文翻译' }))

    expect(await screen.findByText('请发送产品目录。')).toBeTruthy()
    expect(screen.getByText(/已翻译为中文/)).toBeTruthy()
    expect(emailApi.translateConversationMessage).toHaveBeenCalledWith('conversation-1', 'incoming-1', 'zh-CN')
  })

  it('shows a retry state and never says translated when the provider fails', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: [conversation()] })
    emailApi.translateConversationMessage.mockResolvedValue({
      ok: false,
      error: { code: 'translation_unavailable', message: '翻译失败，请稍后重试。' },
    })
    const user = userEvent.setup()
    renderInbox()

    await screen.findAllByText('Please send the catalog.')
    await user.click(screen.getByRole('button', { name: '切换为中文翻译' }))

    expect(await screen.findByRole('button', { name: '重试翻译' })).toBeTruthy()
    expect(screen.queryByText(/已翻译为中文/)).toBeNull()
    expect(screen.getAllByText('Please send the catalog.')).toHaveLength(2)
  })

  it('persists A/B stars independently and sends read state mutations', async () => {
    emailApi.listLiveConversations.mockResolvedValue({
      ok: true,
      conversations: [
        conversation({ starred: false, read: false, archived: false }),
        conversation({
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
            scores: {},
          },
          starred: false,
          read: false,
          archived: false,
        }),
      ],
    })
    emailApi.setConversationState.mockImplementation(async (_id: string, patch: Record<string, boolean>) => ({
      ok: true,
      state: { starred: false, read: false, archived: false, ...patch },
    }))
    const user = userEvent.setup()
    renderInbox()

    const firstStar = await screen.findByRole('button', { name: '星标会话' })
    expect(firstStar.getAttribute('aria-pressed')).toBe('false')
    await user.click(firstStar)
    await waitFor(() => expect(emailApi.setConversationState).toHaveBeenCalledWith('conversation-1', { starred: true }))
    expect(screen.getByRole('button', { name: '取消星标会话' }).getAttribute('aria-pressed')).toBe('true')

    await user.click(screen.getByRole('button', { name: /Ada · Example/ }))
    await waitFor(() => expect(emailApi.setConversationState).toHaveBeenCalledWith('conversation-2', { read: true }))
    expect(screen.getByRole('button', { name: '星标会话' }).getAttribute('aria-pressed')).toBe('false')
    await user.click(screen.getByRole('button', { name: '星标会话' }))
    await waitFor(() => expect(emailApi.setConversationState).toHaveBeenCalledWith('conversation-2', { starred: true }))
  })

  it('does not select an archived conversation after refresh or login', async () => {
    emailApi.listLiveConversations.mockResolvedValue({
      ok: true,
      conversations: [
        conversation({ archived: true }),
        conversation({
          id: 'conversation-visible',
          externalThreadId: 'thread-visible',
          customerName: 'Visible Buyer',
          customerCompany: 'Visible Co',
          customerHandle: 'visible@example.com',
          archived: false,
          customer: {
            company: 'Visible Co', country: 'China', city: 'Shanghai',
            contactName: 'Visible Buyer', contactTitle: 'Buyer', stage: 'qualified', scores: {},
          },
        }),
      ],
    })

    renderInbox()

    expect(await screen.findByText('来自 Email · visible@example.com')).toBeTruthy()
    expect(screen.queryByText('来自 Email · postmaster@szyqai.com')).toBeNull()
  })
})

describe('Autonomous reply run disclosure', () => {
  it('renders both records with the returned statuses and reasons', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: [conversation()] })
    emailApi.listAutonomousReplyRuns.mockResolvedValue({
      ok: true,
      runs: [
        autonomousReplyRun({
          id: 'run-sent',
          status: 'sent',
          reason: 'reply-sent',
          createdAt: '2026-09-06T02:00:00.000Z',
        }),
        autonomousReplyRun({
          id: 'run-held',
          status: 'held',
          reason: 'key-node:pricing(报价/价格)',
          createdAt: '2026-09-06T01:00:00.000Z',
        }),
      ],
    })

    renderInbox()

    expect(await screen.findByText('reply-sent')).toBeTruthy()
    expect(screen.getByText('key-node:pricing(报价/价格)')).toBeTruthy()
    // 状态过去是「已发送（sent）」，中文标签后面还跟着枚举原值；括号那截已删。
    expect(screen.getByText(/已发送/)).toBeTruthy()
    expect(screen.getByText(/已拦截/)).toBeTruthy()
    expect(document.body.textContent).not.toContain('（sent）')
    expect(emailApi.listAutonomousReplyRuns).toHaveBeenCalledWith('conversation-1')
  })

  it('keeps draftBody collapsed until expanded and then shows the returned body', async () => {
    const draftBody = '这是一段来自数据库的被拦截草稿正文。'
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: [conversation()] })
    emailApi.listAutonomousReplyRuns.mockResolvedValue({
      ok: true,
      runs: [autonomousReplyRun({ draftBody })],
    })
    const user = userEvent.setup()

    renderInbox()

    const summary = await screen.findByText('草稿正文')
    expect(summary.closest('details')?.open).toBe(false)
    await user.click(summary)
    expect(screen.getByText(draftBody)).toBeTruthy()
    expect(summary.closest('details')?.open).toBe(true)
  })

  it('shows a failure state instead of the empty state when the records request fails', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: [conversation()] })
    emailApi.listAutonomousReplyRuns.mockResolvedValue({
      ok: false,
      error: { message: '自动回复记录服务不可用' },
    })

    renderInbox()

    expect((await screen.findByRole('alert')).textContent).toBe('自动回复记录加载失败：自动回复记录服务不可用')
    expect(screen.queryByText('该会话没有自动回复记录。')).toBeNull()
  })

  /**
   * 自动回复记录是辅助性的次要信息，不是用户打开会话时要找的东西。
   * 按渐进式披露的惯例：没有就整块不占位，加载中也不弹提示——用户并没有在等它，
   * 一句「正在加载…」只会让人以为这里本该有内容。
   */
  it('没有记录时整块隐藏，而不是留一句「该会话没有自动回复记录」占着位置', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: [conversation()] })
    emailApi.listAutonomousReplyRuns.mockResolvedValue({ ok: true, runs: [] })

    renderInbox()

    // 先等这一趟请求真的发出去（意味着会话已选中），「没有那一块」才是结论而不是还没加载到。
    await waitFor(() => expect(emailApi.listAutonomousReplyRuns).toHaveBeenCalled())
    expect(screen.queryByRole('region', { name: '自动回复记录' })).toBeNull()
    expect(screen.queryByText('该会话没有自动回复记录。')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('加载过程中保持静默，不显示「正在加载自动回复记录…」', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: [conversation()] })
    // 永不落地的请求：把加载态固定住，才能断言这段时间里界面上确实没有它。
    emailApi.listAutonomousReplyRuns.mockReturnValue(new Promise(() => {}))

    renderInbox()

    await waitFor(() => expect(emailApi.listAutonomousReplyRuns).toHaveBeenCalled())
    expect(screen.queryByText('正在加载自动回复记录…')).toBeNull()
    expect(screen.queryByRole('region', { name: '自动回复记录' })).toBeNull()
  })
})

/**
 * 工作台「最近询盘」点某一行，打开的却永远是列表里的第一条——因为那个跳转从来没带过目标
 * （navigate('/inbox')），而这边的 selectedId 也从不读地址。用户以为自己点错了。
 */
describe('统一回复的会话深链', () => {
  /** 两条会话，各自带一句只属于自己的**消息正文**——消息流只渲染选中那条，所以它能证明「选中的是谁」。 */
  function twoConversations() {
    return [
      withMessage(conversation({ id: 'conversation-1', preview: '第一条摘要' }), '第一条会话的消息正文'),
      withMessage(
        conversation({ id: 'conversation-target', customerHandle: 'target@example.com', preview: '第二条摘要' }),
        '第二条会话的消息正文',
      ),
    ]
  }

  it('带 ?conversation= 进来时选中指定会话，而不是默认的第一条', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: twoConversations() })

    renderInbox('/inbox?conversation=conversation-target')

    // 断言「右边显示的是哪封信」——这才是用户感知到的选中，选中态的样式怎么画是另一回事。
    expect(await screen.findByText('第二条会话的消息正文')).toBeTruthy()
    expect(screen.queryByText('第一条会话的消息正文')).toBeNull()
  })

  it('深链指向的会话不在列表里时，回落到第一条而不是留一片空白', async () => {
    // 会话可能已归档或已不可见。给出可用的东西，好过让用户对着空面板猜。
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: twoConversations() })

    renderInbox('/inbox?conversation=conversation-missing')

    expect(await screen.findByText('第一条会话的消息正文')).toBeTruthy()
  })

  it('手选其他会话后地址跟着更新，刷新不会跳回深链里那条', async () => {
    emailApi.listLiveConversations.mockResolvedValue({ ok: true, conversations: twoConversations() })
    const user = userEvent.setup()

    renderInbox('/inbox?conversation=conversation-1')

    await screen.findByText('第一条会话的消息正文')
    // 列表里的摘要文本是这一行独有的，点它等于点这一行（事件冒泡到整行按钮）。
    await user.click(screen.getByText('第二条摘要'))

    await waitFor(() => {
      expect(screen.getByTestId('location').textContent).toContain('conversation=conversation-target')
    })
  })
})

/** 把会话的唯一一条消息正文换掉，用来在消息流里辨认「当前选中的是哪条会话」。 */
function withMessage(dto: LiveConversationDto, text: string): LiveConversationDto {
  return { ...dto, messages: dto.messages.map((message) => ({ ...message, text })) }
}

function LocationProbe() {
  const location = useLocation()
  return <span data-testid="location">{location.pathname}{location.search}</span>
}

function renderInbox(initialEntry = '/inbox') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Inbox />
      <LocationProbe />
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
    starred: false,
    read: false,
    archived: false,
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

function autonomousReplyRun(overrides: Partial<AutonomousReplyRunDto> = {}): AutonomousReplyRunDto {
  return {
    id: 'run-1',
    tenantId: 'tenant-1',
    conversationId: 'conversation-1',
    messageUid: 'message-1',
    leadId: null,
    status: 'held',
    reason: 'reply-held',
    inboundVerdict: 'hold',
    inboundReason: 'reply-held',
    sendPreflightOk: null,
    sendPreflightReason: null,
    draftVerdict: null,
    draftReason: null,
    attachmentDecision: null,
    attachmentReasons: null,
    draftBody: null,
    draftLanguage: null,
    draftChars: null,
    draftMs: null,
    totalMs: 12,
    createdAt: '2026-09-06T00:00:00.000Z',
    ...overrides,
  }
}
