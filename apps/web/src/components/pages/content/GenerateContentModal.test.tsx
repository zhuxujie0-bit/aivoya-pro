// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GenerateContentModal } from './GenerateContentModal'
import { listProducts } from '@/lib/products/client'

vi.mock('@/lib/products/client', () => ({ listProducts: vi.fn() }))

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111'
const PRODUCT = {
  id: PRODUCT_ID,
  name: '库中水泵',
  description: '',
  status: 'ACTIVE' as const,
  knowledgePointCount: 3,
  sourceFileCount: 1,
  version: 1,
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
}

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
  window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false)
  window.HTMLElement.prototype.setPointerCapture = vi.fn()
  window.HTMLElement.prototype.releasePointerCapture = vi.fn()
  window.matchMedia = window.matchMedia ?? vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  })
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

describe('GenerateContentModal 真实产品', () => {
  it('从产品接口加载选项，并使用真实 productId 生成', async () => {
    vi.mocked(listProducts).mockResolvedValue({ items: [PRODUCT], nextCursor: null })
    const requests: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/api/v1/media/jobs') && init?.method === 'POST') {
        requests.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        return new Response(JSON.stringify({ ok: true, jobId: 'job-1' }))
      }
      return new Response(JSON.stringify({ ok: true, status: 'done', asset: {
        id: 'asset-1', type: 'poster', title: '结果', prompt: '', productId: PRODUCT_ID,
        market: '实际市场', channel: 'email', role: '采购负责人', status: 'draft',
        textContent: null, fileUrl: '/asset.webp', mimeType: 'image/webp', demo: false,
        createdAt: '2026-09-01T00:00:00.000Z',
      } }))
    }))

    render(<GenerateContentModal open type="海报" onOpenChange={() => {}} onSaved={() => {}} />)
    expect(await screen.findByText('库中水泵')).toBeTruthy()

    const user = userEvent.setup()
    await user.type(screen.getByPlaceholderText('输入真实目标市场'), '实际市场')
    await user.click(screen.getByRole('button', { name: /^生成$/ }))
    await waitFor(() => expect(requests).toHaveLength(1))
    expect(requests[0]?.productId).toBe(PRODUCT_ID)
    expect(requests[0]?.market).toBe('实际市场')
    expect(requests[0] && 'referenceImage' in requests[0]).toBe(false)
  })

  it('区分产品加载失败和真实空结果', async () => {
    vi.mocked(listProducts).mockRejectedValueOnce(new Error('offline'))
    const { unmount } = render(<GenerateContentModal open type="海报" onOpenChange={() => {}} onSaved={() => {}} />)
    expect((await screen.findByRole('alert')).textContent).toContain('产品档案加载失败')

    unmount()
    vi.mocked(listProducts).mockResolvedValueOnce({ items: [], nextCursor: null })
    render(<GenerateContentModal open type="海报" onOpenChange={() => {}} onSaved={() => {}} />)
    expect(await screen.findByText('暂无产品档案')).toBeTruthy()
  })
})
