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
    expect(within(card).getByTitle('2 个来源文件')).toBeTruthy()
    expect(within(card).getByTitle('7 条知识点')).toBeTruthy()
    // 状态是后端枚举（ACTIVE/ARCHIVED），界面必须用中文文案，不直出内部标识符（AGENTS.md）。
    expect(within(card).getByText('生效中')).toBeTruthy()
    /*
      这条断言守的是「没有编造的数值」，不是「不许出现维度名」。
      早期 mock 版满屏假分数（可信度 87%、七维评分条），所以这里原本粗暴地禁掉了「可信度」三个字；
      但六维雷达图把「可信度依据」当轴标签画在图上是真实结构的一部分，禁字面会连真实标签一起误伤。
      现在把断言落回真正的风险点：本用例把评分接口 mock 成失败，卡片就必须老实走空态，
      不能凭空长出任何百分比或分数。
    */
    // 分数只能来自接口。卡片必须真的去问 /dimension-scores 拿六维评分，
    // 而不是像早期 mock 版那样从页面里的常量取数——那正是假分数的来源。
    await waitFor(() => expect(getProductDimensionScores).toHaveBeenCalledWith(PRODUCT_ID))
    // 本用例把这个接口 mock 成失败，卡片就必须老实走空态，不能凭空长出任何百分比或分数。
    expect(await within(card).findByText('暂无评分数据')).toBeTruthy()
    expect(card.textContent).not.toMatch(/\d+\s*%/)
    // 「事实证据」是析微七维里被砍掉、不参与六维评分的那一维，出现即说明旧的 mock 七维评分回潮了。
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
    expect(screen.getByText('已删除')).toBeTruthy()
    expect(listProducts).toHaveBeenCalledTimes(2)
  })
})
