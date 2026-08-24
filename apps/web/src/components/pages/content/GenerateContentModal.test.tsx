// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GenerateContentModal } from './GenerateContentModal'
import { addAnalyzedProduct, type AnalyzedProduct } from '@/lib/products/analyzed-store'

const THUMB = 'data:image/jpeg;base64,REFIMG'

interface JobCall {
  url: string
  body: Record<string, unknown>
}

const DONE_ASSET = {
  id: 'asset-1',
  type: 'poster',
  title: '德国·采购负责人·海报',
  prompt: '…',
  productId: 'analyzed-test-1',
  market: '德国',
  channel: 'email',
  role: '采购负责人',
  status: 'draft',
  textContent: null,
  fileUrl: '/api/v1/media/assets/asset-1/file',
  mimeType: 'image/webp',
  demo: false,
  createdAt: '2026-08-19T00:00:00.000Z',
}

function makeAnalyzed(overrides: Partial<AnalyzedProduct> = {}): AnalyzedProduct {
  return {
    id: 'analyzed-test-1',
    productName: '测试水泵',
    confidence: 92,
    summary: '',
    knowledge: { facts: [], advantages: [], benefits: [], roles: [], scenarios: [], limits: [], credibility: [] },
    knowledgeCount: 0,
    thumbnailDataUrl: THUMB,
    fileName: 'pump.png',
    analyzedAt: new Date().toISOString(),
    ...overrides,
  }
}

function stubMediaFetch(calls: JobCall[]) {
  vi.stubGlobal('fetch', async (url: unknown, init?: RequestInit) => {
    const u = String(url)
    if (u.endsWith('/api/v1/media/jobs') && init?.method === 'POST') {
      calls.push({ url: u, body: JSON.parse(String(init.body)) as Record<string, unknown> })
      return new Response(JSON.stringify({ ok: true, jobId: 'job-1' }))
    }
    if (u.includes('/api/v1/media/jobs/')) {
      return new Response(JSON.stringify({ ok: true, status: 'done', asset: DONE_ASSET }))
    }
    return new Response(JSON.stringify({ ok: false, error: { message: `unexpected ${u}` } }))
  })
}

beforeAll(() => {
  // jsdom 缺失的 API：radix Select / framer-motion 需要
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
  window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false)
  window.HTMLElement.prototype.setPointerCapture = vi.fn()
  window.HTMLElement.prototype.releasePointerCapture = vi.fn()
  window.matchMedia = window.matchMedia ?? vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    onchange: null,
    dispatchEvent: vi.fn(),
  }))
})

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderModal() {
  return render(
    <GenerateContentModal open type="海报" onOpenChange={() => {}} onSaved={() => {}} />,
  )
}

describe('GenerateContentModal 参考图（referenceImage）', () => {
  it('选中有原图的析微分析产品：显示锁定提示，生成时把缩略图作为 referenceImage 传给后端', async () => {
    addAnalyzedProduct(makeAnalyzed())
    const calls: JobCall[] = []
    stubMediaFetch(calls)
    const user = userEvent.setup()
    renderModal()

    // 打开「选择产品」下拉（第一个 combobox），选中析微分析产品
    const productSelect = screen.getAllByRole('combobox')[0]
    await user.click(productSelect)
    await user.click(await screen.findByRole('option', { name: /测试水泵 · 本次分析/ }))

    // 左侧配置区出现锁定提示
    expect(await screen.findByText(/将基于上传原图生成，产品外观保持一致/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: /^生成$/ }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.body.productId).toBe('analyzed-test-1')
    expect(calls[0]?.body.referenceImage).toBe(THUMB)
  })

  it('选中无原图的 demo 产品：不显示锁定提示，请求体不带 referenceImage', async () => {
    addAnalyzedProduct(makeAnalyzed())
    const calls: JobCall[] = []
    stubMediaFetch(calls)
    const user = userEvent.setup()
    renderModal()

    // 默认选中 demo 产品 gear
    expect(screen.queryByText(/将基于上传原图生成/)).toBeNull()

    await user.click(screen.getByRole('button', { name: /^生成$/ }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.body.productId).toBe('gear')
    expect(calls[0]?.body && 'referenceImage' in calls[0].body).toBe(false)
  })
})
