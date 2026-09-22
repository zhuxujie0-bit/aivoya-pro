// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { RecentInquiries } from './RecentInquiries'
import { listLiveConversations, type LiveConversationDto } from '@/lib/email/inbox-client'

vi.mock('@/lib/email/inbox-client', () => ({ listLiveConversations: vi.fn() }))

beforeEach(() => {
  vi.mocked(listLiveConversations).mockReset()
  // 表格行用 framer-motion 的 whileInView 入场，它要 IntersectionObserver；jsdom 没有这个 API，
  // 缺了会让整个组件在渲染期抛错、DOM 里一个节点都不剩。
  vi.stubGlobal('IntersectionObserver', class {
    readonly root = null
    readonly rootMargin = '0px'
    readonly thresholds = [0]
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords(): IntersectionObserverEntry[] { return [] }
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function LocationProbe() {
  const location = useLocation()
  return <span data-testid="location">{location.pathname}{location.search}</span>
}

function renderFeed() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <RecentInquiries />
      <LocationProbe />
    </MemoryRouter>,
  )
}

describe('工作台最近询盘', () => {
  /**
   * 线上真实出现过：整列客户名是空白的，同一行的渠道、等级、时间却都正常。
   * 用户问的是「这是真没有信息，还是加载失败？」——空白最大的代价就是它把这两种处境画成同一个样子。
   *
   * 根因：服务端把 customerName/customerCompany/customerHandle 都声明成 string（无值时是空串），
   * 而这里原本用 `??` 链降级，`??` 只拦 null/undefined，于是链在第一项就停住。
   */
  it('公司名为空串时降级到邮箱域名，而不是渲染成一片空白', async () => {
    vi.mocked(listLiveConversations).mockResolvedValue({
      ok: true,
      conversations: [inquiry({ customerCompany: '', customerName: '', customerHandle: 'info@hayespestcontrol.site' })],
    } as never)

    renderFeed()

    expect(await screen.findByText('hayespestcontrol.site')).toBeTruthy()
  })

  it('连邮箱地址都没有时给出明确兜底文案，不留空白', async () => {
    vi.mocked(listLiveConversations).mockResolvedValue({
      ok: true,
      conversations: [inquiry({ customerCompany: '', customerName: '', customerHandle: '' })],
    } as never)

    renderFeed()

    // 「未知客户」至少告诉用户我们确实没这条信息；空白只会让人以为界面坏了。
    expect(await screen.findByText('未知客户')).toBeTruthy()
  })

  /**
   * 点某一行打开的却永远是统一回复里的第一条会话——因为这个跳转从来没带过目标。
   * 用户以为自己点错了，实际是产品没把「点的是哪一条」传过去。
   */
  it('点击某一行时把会话 id 带进地址，而不是光跳到统一回复', async () => {
    vi.mocked(listLiveConversations).mockResolvedValue({
      ok: true,
      conversations: [inquiry({ id: 'conversation-target', customerName: '目标客户联系人' })],
    } as never)
    const user = userEvent.setup()

    renderFeed()

    await user.click(await screen.findByText('目标客户联系人'))

    await waitFor(() => {
      expect(screen.getByTestId('location').textContent).toBe('/inbox?conversation=conversation-target')
    })
  })
})

function inquiry(overrides: Partial<LiveConversationDto> = {}): LiveConversationDto {
  return {
    id: 'conversation-1',
    externalThreadId: 'thread-1',
    subject: 'Inquiry',
    customerName: 'Postmaster',
    customerCompany: 'SZYQAI',
    customerHandle: 'postmaster@szyqai.com',
    intent: '一般沟通',
    language: 'English',
    preview: 'Hello.',
    unread: 0,
    starred: false,
    read: true,
    archived: false,
    aiNote: '',
    confidence: 0.9,
    salesCategory: 'uncertain',
    salesClassificationConfidence: 0.5,
    leadId: null,
    credibilityScore: null,
    maturityScore: null,
    priorityScore: null,
    conversionProbability: null,
    conversionState: 'uncalibrated',
    scoreUpdatedAt: null,
    lastMessageAt: '2026-09-22T09:00:00.000Z',
    draft: null,
    messages: [],
    ...overrides,
  } as LiveConversationDto
}
