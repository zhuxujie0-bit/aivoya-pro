// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router'

import {
  archiveProduct, getProduct, getProductDimensionScores, getProductProfileImages, listProductFiles, listProductParseJobs, updateProductName,
} from '@/lib/products/client'
import ProductDetail from './ProductDetail'

vi.mock('@/lib/products/client', () => ({
  archiveProduct: vi.fn(),
  getProduct: vi.fn(),
  getProductDimensionScores: vi.fn(),
  getProductProfileImages: vi.fn(),
  listProductFiles: vi.fn(),
  listProductParseJobs: vi.fn(),
  updateProductName: vi.fn(),
}))

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111'
const FILE_ID = '22222222-2222-4222-8222-222222222222'
const JOB_ID = '33333333-3333-4333-8333-333333333333'
const NOW = '2026-09-02T08:00:00.000Z'

beforeEach(() => {
  vi.mocked(getProduct).mockResolvedValue({
    id: PRODUCT_ID,
    name: '精密齿板',
    description: '产品说明',
    status: 'ACTIVE',
    knowledgePointCount: 0,
    sourceFileCount: 1,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  })
  vi.mocked(listProductFiles).mockResolvedValue({
    items: [{ id: FILE_ID, productId: PRODUCT_ID, originalName: 'manual.pdf' } as never],
    nextCursor: null,
  })
  vi.mocked(listProductParseJobs).mockResolvedValue({
    items: [{
      id: JOB_ID,
      type: 'product.prepare-evidence.v2',
      status: 'SUCCEEDED',
      generation: 0,
      attempts: 1,
      progress: 100,
      errorCode: null,
      createdAt: NOW,
      updatedAt: NOW,
      result: {
        productId: PRODUCT_ID,
        productFileId: FILE_ID,
        sourceFileSha256: 'a'.repeat(64),
        businessOutcome: 'NEEDS_VISION',
        profiles: ['METADATA', 'TABLE', 'TEXT'],
        blockCount: 0,
      },
    } as never],
    nextCursor: null,
  })
  vi.mocked(getProductDimensionScores).mockRejectedValue(new Error('评分读取失败'))
  vi.mocked(getProductProfileImages).mockRejectedValue(new Error('图片读取失败'))
  vi.mocked(updateProductName).mockResolvedValue({
    id: PRODUCT_ID,
    name: '新产品名',
    description: '产品说明',
    status: 'ACTIVE',
    knowledgePointCount: 0,
    sourceFileCount: 1,
    version: 2,
    createdAt: NOW,
    updatedAt: NOW,
  })
  vi.mocked(archiveProduct).mockResolvedValue({
    id: PRODUCT_ID,
    name: '精密齿板',
    description: '产品说明',
    status: 'ARCHIVED',
    knowledgePointCount: 0,
    sourceFileCount: 1,
    version: 2,
    createdAt: NOW,
    updatedAt: NOW,
  })
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe('ProductDetail canonical product evidence', () => {
  it('loads the real product, parse job outcome, and evidence panel for a canonical product id', async () => {
    render(
      <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
        <Routes>
          <Route path="/products/:id" element={<ProductDetail />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('精密齿板')).toBeTruthy()
    expect(screen.getByText('正在读取图片内容')).toBeTruthy()
    expect(screen.getByText('资料读取结果')).toBeTruthy()
    expect(screen.getByText(/manual\.pdf/)).toBeTruthy()
  })

  it('renders the real overview sources, generated cover, and maps missing scores to null axes', async () => {
    vi.mocked(getProductDimensionScores).mockResolvedValue({
      ok: true,
      productId: PRODUCT_ID,
      calculatedAt: NOW,
      overview: {
        label: '产品简介 / 产品定位',
        hasData: true,
        items: [{ title: '产品定位', content: '用于工业散热。', sources: [{ fileName: 'manual.pdf', location: '第 2 页' }] }],
      },
      materialSummary: { total: 1, parsed: 1 },
      dimensions: ['advantages', 'benefits', 'roles', 'scenarios', 'limits', 'credibility'].map((key) => ({
        key,
        label: key,
        score: 72,
        hasData: key === 'advantages',
        reason: '真实理由',
        metrics: { itemCount: 1, substantiveItemCount: 1, evidenceBackedItemCount: 1, preciseEvidenceItemCount: 1, sourceFileCount: 1, averageContentLength: 20 },
      })),
    } as never)
    vi.mocked(getProductProfileImages).mockResolvedValue({
      ok: true,
      productId: PRODUCT_ID,
      avatar: { status: 'empty', message: '产品视觉素材暂未生成。' },
      cover: { status: 'ready', mimeType: 'image/png', byteSize: 12, contentPath: `/api/v1/product-profile-images/${PRODUCT_ID}/cover/content`, updatedAt: NOW },
    } as never)

    render(
      <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
        <Routes>
          <Route path="/products/:id" element={<ProductDetail />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('产品定位')).toBeTruthy()
    expect(screen.getAllByText('manual.pdf').length).toBeGreaterThan(0)
    expect(screen.getByText('第 2 页')).toBeTruthy()
    expect(screen.getByRole('img', { name: '精密齿板封面图' })).toBeTruthy()
    const radar = screen.getByRole('img', { name: '六维评分雷达图' })
    expect(radar.querySelectorAll('line')).toHaveLength(5)
  })

  it('renames the canonical product and updates the displayed name', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
        <Routes>
          <Route path="/products/:id" element={<ProductDetail />} />
        </Routes>
      </MemoryRouter>,
    )

    await user.click(await screen.findByRole('button', { name: '重命名' }))
    const dialog = await screen.findByRole('alertdialog')
    const input = within(dialog).getByRole('textbox', { name: '产品名称' })
    await user.clear(input)
    await user.type(input, '新产品名')
    await user.click(within(dialog).getByRole('button', { name: '确认重命名' }))

    await waitFor(() => expect(updateProductName).toHaveBeenCalledWith(PRODUCT_ID, '新产品名'))
    expect(await screen.findByRole('heading', { name: '新产品名' })).toBeTruthy()
  })

  it('disables refresh and spins while the file status request is pending', async () => {
    const user = userEvent.setup()
    let resolveRefresh: (() => void) | undefined

    render(
      <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
        <Routes>
          <Route path="/products/:id" element={<ProductDetail />} />
        </Routes>
      </MemoryRouter>,
    )

    const refreshButton = await screen.findByRole('button', { name: '刷新状态' })
    vi.mocked(listProductFiles).mockImplementationOnce(() => new Promise((resolve) => {
      resolveRefresh = () => resolve({ items: [], nextCursor: null })
    }))
    await user.click(refreshButton)
    expect(refreshButton.disabled).toBe(true)
    expect(refreshButton.querySelector('svg')?.classList.contains('animate-spin')).toBe(true)

    resolveRefresh?.()
    await waitFor(() => expect(refreshButton.disabled).toBe(false))
    expect(refreshButton.querySelector('svg')?.classList.contains('animate-spin')).toBe(false)
  })

  it('archives the canonical product and returns to the product list', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
        <Routes>
          <Route path="/products/:id" element={<ProductDetail />} />
          <Route path="/products" element={<p>产品列表</p>} />
        </Routes>
      </MemoryRouter>,
    )

    await user.click(await screen.findByRole('button', { name: '删除产品' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('删除后该产品及其资料将不再显示。')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: '确认删除' }))

    await waitFor(() => expect(archiveProduct).toHaveBeenCalledWith(PRODUCT_ID))
    expect(await screen.findByText('产品列表')).toBeTruthy()
  })

  it('「添加资料」出现在标题行主操作区，不只埋在页面底部', async () => {
    // 原来它只在页面最底部的「产品资料」区块里，被资料列表和解析内容压住，
    // 铭哥因此以为这个功能不存在。它是这个页面最高频的动作，得在首屏就够得着。
    render(
      <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
        <Routes>
          <Route path="/products/:id" element={<ProductDetail />} />
        </Routes>
      </MemoryRouter>,
    )

    await screen.findByRole('button', { name: '生成内容资产' })
    const addButtons = screen.getAllByRole('button', { name: '添加资料' })
    expect(addButtons.length).toBe(2)
    // 主操作区那个和「生成内容资产」是同一个父容器里的兄弟节点。
    const primaryBar = screen.getByRole('button', { name: '生成内容资产' }).parentElement!
    expect(within(primaryBar).getByRole('button', { name: '添加资料' })).toBeTruthy()
    // 旧文案承诺的是"选完就传"，那条行为已经改掉了。
    expect(document.body.textContent).not.toContain('资料会直接归入当前产品')
  })
})
