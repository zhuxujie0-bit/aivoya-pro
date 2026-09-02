// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router'
import type { ProductFileView, ProductView } from '@aivoya/contracts/products'
import { addAnalyzedProduct } from '../lib/products/analyzed-store'

import Products from './Products'
import ProductDetail from './ProductDetail'

vi.mock('framer-motion', async () => {
  const React = await import('react')
  const Motion = new Proxy({}, { get: (_target, tag) => ({ children, ...props }: Record<string, unknown>) => {
    for (const key of ['initial', 'animate', 'exit', 'transition', 'variants']) delete props[key]
    return React.createElement(String(tag), props, children as React.ReactNode)
  } })
  return { motion: Motion, AnimatePresence: ({ children }: { children: React.ReactNode }) => children }
})
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }, Toaster: () => null }))
vi.mock('@/components/pages/products/UploadPanel', () => ({ UploadPanel: () => <div>上传区</div> }))
vi.mock('@/components/pages/products/ProductCard', () => ({ ProductCard: () => <div>演示产品</div> }))

const productId = '11111111-1111-4111-8111-111111111111'
const fileId = '22222222-2222-4222-8222-222222222222'
const now = '2026-09-01T08:00:00.000Z'
const product: ProductView = {
  id: productId, name: 'canonical 齿轮', description: '真实 PostgreSQL 产品',
  status: 'ACTIVE', knowledgePointCount: 12, sourceFileCount: 2, version: 1, createdAt: now, updatedAt: now,
}
const files: ProductFileView[] = [
  { id: fileId, productId, originalName: 'parsed-manual.pdf', mimeType: 'application/pdf', size: '10', sha256: 'a'.repeat(64), kind: 'DOCUMENT', status: 'PARSED', createdAt: now },
  { id: '33333333-3333-4333-8333-333333333333', productId, originalName: 'processing.pdf', mimeType: 'application/pdf', size: '10', sha256: 'b'.repeat(64), kind: 'DOCUMENT', status: 'PROCESSING', createdAt: now },
]

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

function apiFetch(input: RequestInfo | URL): Promise<Response> {
  const url = String(input)
  if (url === '/api/v1/products?limit=100') return Promise.resolve(json({ items: [product], nextCursor: null }))
  if (url === `/api/v1/products/${productId}`) return Promise.resolve(json(product))
  if (url === `/api/v1/products/${productId}/files?limit=100`) return Promise.resolve(json({ items: files, nextCursor: null }))
  return Promise.resolve(json({ items: [], nextCursor: null }))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
  vi.clearAllMocks()
})

describe('canonical product library and generation entry', () => {
  it('shows uploaded canonical products in the products listing', async () => {
    vi.stubGlobal('fetch', vi.fn(apiFetch))
    render(<MemoryRouter><Products /></MemoryRouter>)

    expect(await screen.findByText('canonical 齿轮')).toBeTruthy()
    expect(screen.getByText((_text, element) => element?.textContent === '2份产品资料')).toBeTruthy()
    expect(screen.getByText((_text, element) => element?.textContent === '12条知识点')).toBeTruthy()
  })

  it('settles to an honest empty state after an empty canonical response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ items: [], nextCursor: null })))
    render(<MemoryRouter><Products /></MemoryRouter>)
    expect(await screen.findByText('暂无 canonical 产品档案，上传资料后可在此查看')).toBeTruthy()
    expect(screen.getByText('本次分析与演示产品')).toBeTruthy()
  })

  it('shows real file parse states and opens the existing generation workflow preselected to this product', async () => {
    vi.stubGlobal('fetch', vi.fn(apiFetch))
    render(
      <MemoryRouter initialEntries={[`/products/${productId}`]}>
        <Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: 'canonical 齿轮' })).toBeTruthy()
    expect(screen.getByText('parsed-manual.pdf')).toBeTruthy()
    expect(screen.getByText('已解析')).toBeTruthy()
    expect(screen.getByText('processing.pdf')).toBeTruthy()
    expect(screen.getByText('解析中')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '生成内容资产' }))
    expect(await screen.findByRole('heading', { name: '生成内容资产' })).toBeTruthy()
    await waitFor(() => expect((screen.getByLabelText('产品') as HTMLSelectElement).value).toBe(productId))
    expect(await screen.findByText('将自动使用该产品已解析的 1 份资料')).toBeTruthy()
    expect(screen.queryAllByText('parsed-manual.pdf').length).toBe(1)
    expect(screen.queryAllByText('processing.pdf').length).toBe(1)
  })

  it('keeps a canonical detail in loading state while delayed data supersedes local analyzed data', async () => {
    let releaseProduct!: (response: Response) => void
    let releaseFiles!: (response: Response) => void
    const delayedProduct = new Promise<Response>((resolve) => { releaseProduct = resolve })
    const delayedFiles = new Promise<Response>((resolve) => { releaseFiles = resolve })
    const staleAnalyzed = {
      id: productId,
      productName: '旧的本地分析产品',
      confidence: 97,
      summary: '旧的本地分析摘要',
      knowledge: {
        facts: ['旧事实'], advantages: ['旧优势'], benefits: ['旧收益'], roles: ['旧角色'],
        scenarios: ['旧场景'], limits: ['旧限制'], credibility: ['旧可信度'],
      },
      knowledgeCount: 31,
      fileName: 'old-analysis.pdf',
      analyzedAt: now,
    }
    addAnalyzedProduct(staleAnalyzed)
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => String(input).endsWith('/files?limit=100') ? delayedFiles : delayedProduct))

    render(<MemoryRouter initialEntries={[`/products/${productId}`]}><Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes></MemoryRouter>)

    expect(await screen.findByText('正在读取 canonical 产品档案…')).toBeTruthy()
    expect(screen.queryByText('旧的本地分析产品')).toBeNull()
    expect(screen.queryByText('按角色生成价值主张')).toBeNull()

    releaseProduct(json({ ...product, knowledgePointCount: 0 }))
    releaseFiles(json({ items: files, nextCursor: null }))
    expect(await screen.findByRole('heading', { name: product.name })).toBeTruthy()
    expect(screen.getByText((_text, element) => element?.textContent === '2 份 canonical 资料 · 0 条知识点')).toBeTruthy()
  })

  it('does not let an earlier canonical request win after switching to another product', async () => {
    const productAId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const productBId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const productA: ProductView = { ...product, id: productAId, name: 'canonical 产品 A', knowledgePointCount: 4 }
    const productB: ProductView = { ...product, id: productBId, name: 'canonical 产品 B', knowledgePointCount: 7 }
    const fileA: ProductFileView = { ...files[0]!, id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', productId: productAId }
    const fileB: ProductFileView = { ...files[0]!, id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', productId: productBId }
    let releaseAProduct!: (response: Response) => void
    let releaseAFiles!: (response: Response) => void
    let releaseBProduct!: (response: Response) => void
    let releaseBFiles!: (response: Response) => void
    const pending = {
      [productAId]: {
        product: new Promise<Response>((resolve) => { releaseAProduct = resolve }),
        files: new Promise<Response>((resolve) => { releaseAFiles = resolve }),
      },
      [productBId]: {
        product: new Promise<Response>((resolve) => { releaseBProduct = resolve }),
        files: new Promise<Response>((resolve) => { releaseBFiles = resolve }),
      },
    }
    addAnalyzedProduct({
      id: productAId, productName: '本地 A 旧分析', confidence: 95, summary: '', knowledge: {
        facts: [], advantages: [], benefits: [], roles: [], scenarios: [], limits: [], credibility: [],
      }, knowledgeCount: 31, fileName: 'stale-a.pdf', analyzedAt: now,
    })
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      const id = url.includes(productBId) ? productBId : productAId
      return url.endsWith('/files?limit=100') ? pending[id].files : pending[id].product
    }))

    function SwitchToB() {
      const navigate = useNavigate()
      return <button type="button" onClick={() => navigate(`/products/${productBId}`)}>切换到 B</button>
    }

    render(
      <MemoryRouter initialEntries={[`/products/${productAId}`]}>
        <Routes><Route path="/products/:id" element={<><SwitchToB /><ProductDetail /></>} /></Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('正在读取 canonical 产品档案…')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '切换到 B' }))
    expect(await screen.findByText('正在读取 canonical 产品档案…')).toBeTruthy()

    releaseAProduct(json(productA))
    releaseAFiles(json({ items: [fileA], nextCursor: null }))
    await waitFor(() => expect(screen.getByText('正在读取 canonical 产品档案…')).toBeTruthy())
    expect(screen.queryByRole('heading', { name: productA.name })).toBeNull()
    expect(screen.queryByText('本地 A 旧分析')).toBeNull()

    releaseBProduct(json(productB))
    releaseBFiles(json({ items: [fileB], nextCursor: null }))
    expect(await screen.findByRole('heading', { name: productB.name })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: productA.name })).toBeNull()
  })

  it('polls PROCESSING to PARSED and then enables generation', async () => {
    let fileReads = 0
    const processing = { ...files[0]!, status: 'PROCESSING' as const }
    const parsed = { ...processing, status: 'PARSED' as const }
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === `/api/v1/products/${productId}`) return json(product)
      if (url === `/api/v1/products/${productId}/files?limit=100`) {
        fileReads += 1
        return json({ items: [fileReads === 1 ? processing : parsed], nextCursor: null })
      }
      if (url === '/api/v1/products?limit=100') return json({ items: [product], nextCursor: null })
      return json({ items: [], nextCursor: null })
    }))
    render(<MemoryRouter initialEntries={[`/products/${productId}`]}><Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes></MemoryRouter>)
    const button = await screen.findByRole('button', { name: '生成内容资产' })
    expect((button as HTMLButtonElement).disabled).toBe(true)
    await waitFor(() => expect(screen.getByText('已解析')).toBeTruthy(), { timeout: 3_000 })
    expect((screen.getByRole('button', { name: '生成内容资产' }) as HTMLButtonElement).disabled).toBe(false)
    expect(fileReads).toBeGreaterThanOrEqual(2)
  })

  it('shows FAILED as terminal without a false retry action', async () => {
    const failed = { ...files[0]!, status: 'FAILED' as const }
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === `/api/v1/products/${productId}`) return json(product)
      if (url === `/api/v1/products/${productId}/files?limit=100`) return json({ items: [failed], nextCursor: null })
      return json({ items: [], nextCursor: null })
    })
    vi.stubGlobal('fetch', fetchImpl)
    render(<MemoryRouter initialEntries={[`/products/${productId}`]}><Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes></MemoryRouter>)
    expect(await screen.findByText('解析失败')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '重新解析' })).toBeNull()
    expect(fetchImpl.mock.calls.some(([input]) => String(input).endsWith(`/files/${failed.id}/parse`))).toBe(false)
  })

  it('maps an in-flight parse job to its file after reload and renders its real percentage', async () => {
    const processing = { ...files[0]!, status: 'PROCESSING' as const }
    const runningJob = {
      id: '44444444-4444-4444-8444-444444444444', type: 'product.parse.v1', productFileId: processing.id,
      status: 'RUNNING', generation: 0, attempts: 1, progress: 37, errorCode: null,
      createdAt: now, updatedAt: now, result: null,
    }
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === `/api/v1/products/${productId}`) return json(product)
      if (url === `/api/v1/products/${productId}/files?limit=100`) return json({ items: [processing], nextCursor: null })
      if (url === `/api/v1/products/${productId}/parse-jobs?limit=100`) return json({ items: [runningJob], nextCursor: null })
      return json({ items: [], nextCursor: null })
    }))
    render(<MemoryRouter initialEntries={[`/products/${productId}`]}><Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes></MemoryRouter>)

    expect(await screen.findByText('37%')).toBeTruthy()
    expect(screen.getByText('解析中')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '开始解析' })).toBeNull()
  })

  it.each([
    ['ACCEPTED', '排队中'],
    ['QUEUED', '已入队'],
  ] as const)('renders %s as %s after a reload', async (status, label) => {
    const processing = { ...files[0]!, status: 'PROCESSING' as const }
    const queuedJob = {
      id: '44444444-4444-4444-8444-444444444444', type: 'product.parse.v1', productFileId: processing.id,
      status, generation: 0, attempts: 0, progress: 0, errorCode: null,
      createdAt: now, updatedAt: now, result: null,
    }
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === `/api/v1/products/${productId}`) return json(product)
      if (url === `/api/v1/products/${productId}/files?limit=100`) return json({ items: [processing], nextCursor: null })
      if (url === `/api/v1/products/${productId}/parse-jobs?limit=100`) return json({ items: [queuedJob], nextCursor: null })
      return json({ items: [], nextCursor: null })
    }))
    render(<MemoryRouter initialEntries={[`/products/${productId}`]}><Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes></MemoryRouter>)

    expect(await screen.findByText(label)).toBeTruthy()
    expect(screen.getByText('0%')).toBeTruthy()
  })

  it('does not present SUCCEEDED as complete until ProductFile is PARSED', async () => {
    const processing = { ...files[0]!, status: 'PROCESSING' as const }
    const succeededJob = {
      id: '44444444-4444-4444-8444-444444444444', type: 'product.parse.v1', productFileId: processing.id,
      status: 'SUCCEEDED', generation: 0, attempts: 1, progress: 100, errorCode: null,
      createdAt: now, updatedAt: now,
      result: { productId, productFileId: processing.id, knowledgeVersionCount: 1 },
    }
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === `/api/v1/products/${productId}`) return json(product)
      if (url === `/api/v1/products/${productId}/files?limit=100`) return json({ items: [processing], nextCursor: null })
      if (url === `/api/v1/products/${productId}/parse-jobs?limit=100`) return json({ items: [succeededJob], nextCursor: null })
      return json({ items: [], nextCursor: null })
    }))
    render(<MemoryRouter initialEntries={[`/products/${productId}`]}><Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes></MemoryRouter>)

    expect(await screen.findByText('解析中')).toBeTruthy()
    expect(screen.queryByText('已解析')).toBeNull()
    expect(screen.getByText('100%')).toBeTruthy()
  })

  it('shows an explicit terminal error from an in-flight parse job', async () => {
    const processing = { ...files[0]!, status: 'PROCESSING' as const }
    const failedJob = {
      id: '44444444-4444-4444-8444-444444444444', type: 'product.parse.v1', productFileId: processing.id,
      status: 'DEAD', generation: 0, attempts: 1, progress: 42, errorCode: 'PARSE_INVALID_DOCUMENT',
      createdAt: now, updatedAt: now, result: null,
    }
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === `/api/v1/products/${productId}`) return json(product)
      if (url === `/api/v1/products/${productId}/files?limit=100`) return json({ items: [processing], nextCursor: null })
      if (url === `/api/v1/products/${productId}/parse-jobs?limit=100`) return json({ items: [failedJob], nextCursor: null })
      return json({ items: [], nextCursor: null })
    }))
    render(<MemoryRouter initialEntries={[`/products/${productId}`]}><Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes></MemoryRouter>)

    expect(await screen.findByText('解析失败')).toBeTruthy()
    expect(screen.getByText('文件为空、损坏或不是有效的 Office/PDF/图片资料。')).toBeTruthy()
  })

  it('fails closed when the initial parse-job listing is unavailable and does not reopen parsing', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === `/api/v1/products/${productId}`) return json(product)
      if (url === `/api/v1/products/${productId}/files?limit=100`) return json({ items: [{ ...files[0]!, status: 'READY' as const }], nextCursor: null })
      if (url === `/api/v1/products/${productId}/parse-jobs?limit=100`) return new Response(JSON.stringify({ code: 'TEMPORARY_UNAVAILABLE' }), { status: 503 })
      return json({ items: [], nextCursor: null })
    }))
    render(<MemoryRouter initialEntries={[`/products/${productId}`]}><Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes></MemoryRouter>)

    expect(await screen.findByText('解析任务状态暂时无法读取，已暂停启动。')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '开始解析' })).toBeNull()
  })

  it('ignores an older refresh response when a newer product state has already arrived', async () => {
    const processing = { ...files[0]!, status: 'PROCESSING' as const }
    const parsed = { ...files[0]!, status: 'PARSED' as const }
    const runningJob = {
      id: '44444444-4444-4444-8444-444444444444', type: 'product.parse.v1', productFileId: processing.id,
      status: 'RUNNING', generation: 0, attempts: 1, progress: 37, errorCode: null,
      createdAt: now, updatedAt: now, result: null,
    }
    let fileReads = 0
    let jobReads = 0
    let releaseOldFiles!: (response: Response) => void
    let releaseOldJobs!: (response: Response) => void
    const oldFiles = new Promise<Response>((resolve) => { releaseOldFiles = resolve })
    const oldJobs = new Promise<Response>((resolve) => { releaseOldJobs = resolve })
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url === `/api/v1/products/${productId}`) return Promise.resolve(json(product))
      if (url === `/api/v1/products/${productId}/files?limit=100`) {
        fileReads += 1
        return fileReads === 1 ? Promise.resolve(json({ items: [processing], nextCursor: null }))
          : fileReads === 2 ? oldFiles : Promise.resolve(json({ items: [parsed], nextCursor: null }))
      }
      if (url === `/api/v1/products/${productId}/parse-jobs?limit=100`) {
        jobReads += 1
        return jobReads === 1 ? Promise.resolve(json({ items: [runningJob], nextCursor: null }))
          : jobReads === 2 ? oldJobs : Promise.resolve(json({ items: [runningJob], nextCursor: null }))
      }
      return Promise.resolve(json({ items: [], nextCursor: null }))
    }))
    render(<MemoryRouter initialEntries={[`/products/${productId}`]}><Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes></MemoryRouter>)

    expect(await screen.findByText('37%')).toBeTruthy()
    const refresh = screen.getByRole('button', { name: '刷新状态' })
    fireEvent.click(refresh)
    fireEvent.click(refresh)
    await waitFor(() => expect(screen.getByText('已解析')).toBeTruthy())
    releaseOldFiles(json({ items: [processing], nextCursor: null }))
    releaseOldJobs(json({ items: [runningJob], nextCursor: null }))
    await waitFor(() => expect(screen.getByText('已解析')).toBeTruthy())
    expect(fileReads).toBeGreaterThanOrEqual(3)
  })

  it('confirms and removes only the selected canonical product association, updating generation eligibility', async () => {
    const parsed = files[0]!
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/v1/products/${productId}`) return json(product)
      if (url === `/api/v1/products/${productId}/files?limit=100`) return json({ items: [parsed], nextCursor: null })
      if (url === `/api/v1/products/${productId}/files/${parsed.id}` && init?.method === 'DELETE') {
        return json({ ...parsed, status: 'DELETED' })
      }
      return json({ items: [], nextCursor: null })
    }))
    render(<MemoryRouter initialEntries={[`/products/${productId}`]}><Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes></MemoryRouter>)

    expect(await screen.findByText('归属产品：canonical 齿轮')).toBeTruthy()
    expect((screen.getByRole('button', { name: '生成内容资产' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '从该产品移除' }))
    expect(await screen.findByRole('heading', { name: '从该产品移除资料？' })).toBeTruthy()
    expect(screen.getByText('这只会移除该资料与产品的关联，绝不会删除原始文件字节。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '确认移除' }))

    await waitFor(() => expect(screen.queryByText(parsed.originalName)).toBeNull())
    expect((screen.getByRole('button', { name: '生成内容资产' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('0 份 canonical 资料 · 12 条知识点')).toBeTruthy()
  })

  it('keeps the product file visible when removal fails', async () => {
    const parsed = files[0]!
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/v1/products/${productId}`) return json(product)
      if (url === `/api/v1/products/${productId}/files?limit=100`) return json({ items: [parsed], nextCursor: null })
      if (url === `/api/v1/products/${productId}/files/${parsed.id}` && init?.method === 'DELETE') {
        return new Response(JSON.stringify({ code: 'PRODUCT_FILE_NOT_FOUND' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
      }
      return json({ items: [], nextCursor: null })
    }))
    render(<MemoryRouter initialEntries={[`/products/${productId}`]}><Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes></MemoryRouter>)

    expect(await screen.findByText(parsed.originalName)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '从该产品移除' }))
    fireEvent.click(await screen.findByRole('button', { name: '确认移除' }))

    expect(await screen.findByText(parsed.originalName)).toBeTruthy()
    expect(await screen.findByRole('alert')).toBeTruthy()
  })
})
