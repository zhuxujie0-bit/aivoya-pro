// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router'

import { getProductDimensionScores, getProductProfileImages, listProducts, listProductFiles, type ProductView } from '@/lib/products/client'
import Products from './Products'

vi.mock('@/lib/products/client', () => ({
  listProducts: vi.fn(),
  listProductFiles: vi.fn(),
  getProductDimensionScores: vi.fn(),
  getProductProfileImages: vi.fn(),
}))

vi.mock('@/components/pages/products/UploadPanel', () => ({
  UploadPanel: () => <div data-testid="upload-panel" />,
}))

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111'
const NOW = '2026-09-02T08:00:00.000Z'

function product(overrides: Partial<ProductView> = {}): ProductView {
  return {
    id: PRODUCT_ID,
    name: '真实产品 Alpha',
    description: '不应在列表卡片展示的说明',
    status: 'ACTIVE',
    knowledgePointCount: 7,
    sourceFileCount: 2,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

function renderProducts() {
  return render(
    <MemoryRouter initialEntries={['/products']}>
      <Routes>
        <Route path="/products" element={<Products />} />
        <Route path="/products/:id" element={<div data-testid="product-detail-route">详情页</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.mocked(listProducts).mockResolvedValue({ items: [product()], nextCursor: null })
  vi.mocked(listProductFiles).mockResolvedValue({ items: [], nextCursor: null })
  vi.mocked(getProductDimensionScores).mockRejectedValue(new Error('评分读取失败'))
  vi.mocked(getProductProfileImages).mockRejectedValue(new Error('图片读取失败'))
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

describe('Products canonical products', () => {
  it('loads and renders real product fields without mock confidence or dimension scores', async () => {
    renderProducts()

    expect(listProducts).toHaveBeenCalledOnce()
    const card = await screen.findByTestId('canonical-product-card')
    expect(within(card).getByText('真实产品 Alpha')).toBeTruthy()
    expect(within(card).getByText('2 个来源文件')).toBeTruthy()
    expect(within(card).getByText('7 条知识点')).toBeTruthy()
    // 状态是后端枚举（ACTIVE/ARCHIVED），界面必须用中文文案，不直出内部标识符（AGENTS.md）。
    expect(within(card).getByText('状态：生效中')).toBeTruthy()
    expect(within(card).queryByText(/可信度/)).toBeNull()
    expect(within(card).queryByText(/事实证据/)).toBeNull()
    expect(screen.getByText('1 个产品知识档案')).toBeTruthy()
    expect(screen.queryByText(/非真实产品数据/)).toBeNull()
  })

  it('clicking a canonical card navigates to its real product detail route', async () => {
    renderProducts()

    const card = await screen.findByTestId('canonical-product-card')
    fireEvent.click(card)

    expect(await screen.findByTestId('product-detail-route')).toBeTruthy()
  })

  it('reloads canonical products after the product-created event', async () => {
    vi.mocked(listProducts)
      .mockResolvedValueOnce({ items: [product()], nextCursor: null })
      .mockResolvedValueOnce({
        items: [product({
          id: '22222222-2222-4222-8222-222222222222',
          name: '上传后产品 Beta',
          status: 'ARCHIVED',
          knowledgePointCount: 11,
          sourceFileCount: 3,
        })],
        nextCursor: null,
      })
    renderProducts()

    await screen.findByText('真实产品 Alpha')
    fireEvent(window, new CustomEvent('aivoya:product-created', {
      detail: { productId: '22222222-2222-4222-8222-222222222222' },
    }))

    await waitFor(() => expect(screen.getByText('上传后产品 Beta')).toBeTruthy())
    expect(screen.getByText('状态：已删除')).toBeTruthy()
    expect(listProducts).toHaveBeenCalledTimes(2)
  })
})
