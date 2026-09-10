// @vitest-environment jsdom
import { LanguageProvider, useLanguage } from '@/i18n/LanguageProvider'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router'

import {
  archiveProduct, getProduct, getProductDimensionScores, getProductProfileImages, listProductFiles, listProductParseJobs, updateProductName,
} from '@/lib/products/client'
import ProductDetail from './ProductDetail'
import { toast } from 'sonner'
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() }, Toaster: () => null }))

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

/** 真实产品上这一段有 134 条；用可数的条数把折叠行为钉死。 */
function mockOverviewItems(count: number): void {
  vi.mocked(getProductDimensionScores).mockResolvedValue({
    ok: true,
    productId: PRODUCT_ID,
    calculatedAt: NOW,
    overview: {
      label: '产品简介 / 产品定位',
      hasData: true,
      items: Array.from({ length: count }, (_unused, index) => ({
        title: `简介条目 ${index + 1}`,
        content: `第 ${index + 1} 条可追溯事实。`,
        sources: [{ fileName: 'manual.pdf', location: '整份文件' }],
      })),
    },
    materialSummary: { total: 1, parsed: 1 },
    dimensions: [],
  } as never)
}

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
      // 契约里 productFileId 是列表项的必填字段（productParseJobListItemSchema）；
      // 这里原来靠 `as never` 漏掉了它，于是按文件关联作业的那些逻辑在测试里全都对不上。
      productFileId: FILE_ID,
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
  localStorage.removeItem('aivoya_locale')
  vi.resetAllMocks()
})

describe('ProductDetail canonical product evidence', () => {
  it('loads the real product and parse job outcome without re-listing the raw extraction', async () => {
    render(
      <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
        <Routes>
          <Route path="/products/:id" element={<ProductDetail />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('精密齿板')).toBeTruthy()
    expect(screen.getByText(/manual\.pdf/)).toBeTruthy()
    // 「资料读取结果」那块面板把抽取出的每条原文又铺了一遍，和「已解析知识」重复，撤了。
    expect(screen.queryByText('资料读取结果')).toBeNull()
    // 但读取结论不重复：只有它回答「这份资料图片读了没有」。它跟着资料本身走，
    // 挂在文件行上，而不是另开一块。
    expect(screen.getByText('正在读取图片内容')).toBeTruthy()
    expect(screen.getByText('这份资料以图片为主，图片内容仍在读取。')).toBeTruthy()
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

  it('产品简介默认只铺开 3 条，其余收在「展开全部 N 条」后面', async () => {
    // 生产实测：这一个 section 全量渲染 134 条，占整页 86% 的高度，把「产品资料」
    // 和上传确认条推到 20 屏之外。默认必须是收起的。
    mockOverviewItems(20)

    render(
      <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
        <Routes>
          <Route path="/products/:id" element={<ProductDetail />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('简介条目 1')).toBeTruthy()
    expect(screen.getAllByRole('heading', { name: /^简介条目 \d+$/u })).toHaveLength(3)
    expect(screen.queryByText('简介条目 4')).toBeNull()
    expect(screen.getByRole('button', { name: '展开全部 20 条' })).toBeTruthy()
    // 「来源」这个标签行重复 20 遍不传递信息，来源本身还在。
    expect(screen.queryByText('来源')).toBeNull()
    expect(screen.getAllByText('manual.pdf').length).toBeGreaterThan(0)
  })

  it('展开后 20 条全在，按钮变「收起」，且跟着整页滚而不是自己开一个滚动区', async () => {
    const user = userEvent.setup()
    mockOverviewItems(20)

    render(
      <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
        <Routes>
          <Route path="/products/:id" element={<ProductDetail />} />
        </Routes>
      </MemoryRouter>,
    )

    await user.click(await screen.findByRole('button', { name: '展开全部 20 条' }))

    expect(screen.getAllByRole('heading', { name: /^简介条目 \d+$/u })).toHaveLength(20)
    expect(screen.getByText('简介条目 20')).toBeTruthy()
    expect(screen.getByRole('button', { name: '收起' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /展开全部/u })).toBeNull()
    // 展开态跟着整页滚。曾经这里套一个 560px 的滚动容器，结果是滚轮在容器和页面之间
    // 来回争夺——滚到容器尽头页面不接手，手感是卡住加回弹。默认只显示三条已经解决了
    // 「一屏被事实清单占满」，展开是用户主动要求看全，不该再被关进一个矮框里。
    const list = screen.getByRole('heading', { name: '简介条目 1' }).closest('article')!.parentElement!
    expect(list.className).not.toContain('max-h-')
    expect(list.className).not.toContain('overflow-y-auto')
    expect(list.getAttribute('data-lenis-prevent')).toBeNull()
  })

  it('条数不超过 3 条时不出现展开按钮', async () => {
    mockOverviewItems(3)

    render(
      <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
        <Routes>
          <Route path="/products/:id" element={<ProductDetail />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('简介条目 3')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /展开全部/u })).toBeNull()
    expect(screen.queryByRole('button', { name: '收起' })).toBeNull()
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

  it('「添加资料」只有一个入口，落在资料区块而不是主操作区', async () => {
    // 曾经主操作区也放过一个同名按钮，为的是它在页面底部不够显眼。结果是两个
    // 「添加资料」同屏，读者要先判断它们是不是同一件事——铭哥看真机时就卡在这里。
    // 入口留在「产品资料」区块标题行：紧挨着资料列表，是找它的人本来就会去的地方。
    render(
      <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
        <Routes>
          <Route path="/products/:id" element={<ProductDetail />} />
        </Routes>
      </MemoryRouter>,
    )

    await screen.findByRole('button', { name: '生成内容资产' })
    expect(screen.getAllByRole('button', { name: '添加资料' }).length).toBe(1)
    // 主操作区只留这个页面真正的主 CTA。
    const primaryBar = screen.getByRole('button', { name: '生成内容资产' }).parentElement!
    expect(within(primaryBar).queryByRole('button', { name: '添加资料' })).toBeNull()
    // 旧文案承诺的是"选完就传"，那条行为已经改掉了。
    expect(document.body.textContent).not.toContain('资料会直接归入当前产品')
  })

  describe('资料已解析但没有事实时的说法', () => {
    async function renderWithOverview(materialSummary: { total: number; parsed: number }) {
      vi.mocked(getProductDimensionScores).mockResolvedValue({
        ok: true,
        productId: PRODUCT_ID,
        calculatedAt: NOW,
        overview: { label: '产品简介 / 产品定位', hasData: false, items: [] },
        materialSummary,
        dimensions: [],
      } as never)
      render(
        <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
          <Routes>
            <Route path="/products/:id" element={<ProductDetail />} />
          </Routes>
        </MemoryRouter>,
      )
      await screen.findByRole('button', { name: '生成内容资产' })
    }

    it('资料解析完却零事实时，不断言"资料里没有证据"', async () => {
      // 提炼环节自己失败（模型不可用等）时也是这个状态。把它讲成正常空态，
      // 等于用一句假话盖住一次真实故障——2026-09-09 就是这么藏了大半天。
      await renderWithOverview({ total: 3, parsed: 3 })

      await waitFor(() => expect(document.body.textContent).toContain('还没有从中提炼出可追溯的事实'))
      expect(document.body.textContent).toContain('已解析 3 份资料')
      expect(document.body.textContent).not.toContain('暂无已解析的产品简介或定位证据')
    })

    it('一份都还没解析时，保留原来的空态说法', async () => {
      await renderWithOverview({ total: 1, parsed: 0 })

      await waitFor(() => expect(document.body.textContent).toContain('暂无已解析的产品简介或定位证据'))
      expect(document.body.textContent).not.toContain('还没有从中提炼出可追溯的事实')
    })
  })
})

function LocaleControl() {
  const { setLocale } = useLanguage()
  return <button data-testid="locale-en" onClick={() => setLocale('en')}>English</button>
}

it('uses the completion locale for a product rename and preserves the new product name', async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof updateProductName>>>()
  vi.mocked(updateProductName).mockReturnValueOnce(pending.promise)
  render(<MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}><LanguageProvider><LocaleControl /><Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes></LanguageProvider></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: '重命名' }))
  const dialog = await screen.findByRole('alertdialog')
  fireEvent.change(within(dialog).getByRole('textbox', { name: '产品名称' }), { target: { value: '中文产品原名' } })
  fireEvent.click(within(dialog).getByRole('button', { name: '确认重命名' }))
  fireEvent.click(screen.getByTestId('locale-en'))
  const product = await getProduct(PRODUCT_ID)
  await act(async () => pending.resolve({ ...product, name: '中文产品原名' }))
  expect(toast.success).toHaveBeenCalledWith('Renamed')
  expect(await screen.findByRole('heading', { name: '中文产品原名' })).toBeTruthy()
  expect(updateProductName).toHaveBeenCalledExactlyOnceWith(PRODUCT_ID, '中文产品原名')
})
