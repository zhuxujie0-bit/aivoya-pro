// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router'

import { getProductProfileImages, listProducts, listProductFiles, type ProductFileView, type ProductView } from '@/lib/products/client'
import Products from './Products'

vi.mock('@/lib/products/client', () => ({
  listProducts: vi.fn(),
  listProductFiles: vi.fn(),
  getProductProfileImages: vi.fn(),
  archiveProduct: vi.fn(),
}))

vi.mock('@/components/pages/products/UploadPanel', () => ({
  UploadPanel: () => <div data-testid="upload-panel" />,
}))

/* 生成浮层自己要拉数据、要恢复在途作业；这里验的是卡片上的入口，不是浮层本身。 */
vi.mock('@/components/pages/content/ContentAssetWorkflowDialog', () => ({
  ContentAssetWorkflowDialog: ({ open }: { open: boolean }) =>
    (open ? <div data-testid="content-asset-workflow-dialog" /> : null),
}))

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111'
const FILE_ID = '33333333-3333-4333-8333-333333333333'
const NOW = '2026-09-02T08:00:00.000Z'

function parsedFile(): ProductFileView {
  return {
    id: FILE_ID,
    productId: PRODUCT_ID,
    originalName: 'manual.pdf',
    kind: 'DOCUMENT',
    status: 'PARSED',
  } as unknown as ProductFileView
}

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
      这条断言守的是「没有编造的数值」。早期 mock 版满屏假分数（可信度 87%、七维评分条），
      现在真实分数也一起从前台撤了——卡片上不该出现任何百分比或分数。
    */
    expect(card.textContent).not.toMatch(/\d+\s*%/)
    // 「事实证据」是析微七维里被砍掉、不参与六维评分的那一维，出现即说明旧的 mock 七维评分回潮了。
    expect(within(card).queryByText(/事实证据/)).toBeNull()
    expect(screen.getByText('1 个产品知识档案')).toBeTruthy()
    expect(screen.queryByText(/非真实产品数据/)).toBeNull()
  })

  it('卡片上不再有六维雷达图，右上角是带二次确认的删除按钮', async () => {
    /*
      六维里好几维在真实产品上是 0 分——不是产品不好，是资料里没有这类信息。
      评不准比不评更伤信任，整块隐藏；算法与 /dimension-scores 接口一行未动。
      删除按钮现在前置到卡片上（原来的「↗」箭头位置），但必须带二次确认，
      单纯出现在卡片上不代表点了就会删——这条断言只守「有按钮、点了不直接删」。
    */
    renderProducts()

    const card = await screen.findByTestId('canonical-product-card')
    expect(within(card).queryByLabelText('六维评分雷达图')).toBeNull()
    expect(within(card).queryByText('能力优势')).toBeNull()
    expect(within(card).queryByText('可信度依据')).toBeNull()

    const deleteButton = within(card).getByRole('button', { name: '删除 真实产品 Alpha' })
    fireEvent.click(deleteButton)

    expect(await screen.findByRole('button', { name: '确认删除' })).toBeTruthy()
    expect(screen.queryByTestId('product-detail-route')).toBeNull()
  })

  it('「生成内容资产」前置到一级页卡片上，没有已解析资料时禁用', async () => {
    // 用户不该为了生成内容先点进二级页。
    renderProducts()

    const card = await screen.findByTestId('canonical-product-card')
    const generate = within(card).getByRole('button', { name: '生成内容资产' })
    expect((generate as HTMLButtonElement).disabled).toBe(true)
    expect(generate.getAttribute('title')).toBe('至少需要一份已解析资料')
  })

  it('有已解析资料时，卡片上点生成就地开浮层，而不是跳进详情页', async () => {
    vi.mocked(listProductFiles).mockResolvedValue({ items: [parsedFile()], nextCursor: null })
    renderProducts()

    const card = await screen.findByTestId('canonical-product-card')
    const generate = within(card).getByRole('button', { name: '生成内容资产' })
    await waitFor(() => expect((generate as HTMLButtonElement).disabled).toBe(false))

    fireEvent.click(generate)

    expect(screen.getByTestId('content-asset-workflow-dialog')).toBeTruthy()
    // 卡片本体是个 Link；按钮的点击不能顺带把人送去详情页。
    expect(screen.queryByTestId('product-detail-route')).toBeNull()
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
