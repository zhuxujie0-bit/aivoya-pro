// @vitest-environment jsdom
import { LanguageProvider, useLanguage } from '@/i18n/LanguageProvider'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router'

import {
  archiveProduct, getProduct, getProductDimensionScores, getProductProfileImages, listProductFiles, listProductParseJobs,
  requestProductProfileImages, updateProductName,
} from '@/lib/products/client'

import ProductDetail from './ProductDetail'
import { toast } from 'sonner'
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() }, Toaster: () => null }))

vi.mock('@/lib/products/client', () => ({
  archiveProduct: vi.fn(),
  getProduct: vi.fn(),
  /* 页面已经不读它了；留着这颗 spy 就是为了断言"一次都没问过"。 */
  getProductDimensionScores: vi.fn(),
  getProductProfileImages: vi.fn(),
  listProductFiles: vi.fn(),
  listProductParseJobs: vi.fn(),
  requestProductProfileImages: vi.fn(),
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
  vi.mocked(getProductProfileImages).mockRejectedValue(new Error('图片读取失败'))
  vi.mocked(requestProductProfileImages).mockResolvedValue(undefined)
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

  it('只渲染 AI 封面图；六维雷达图、产品简介 / 定位、已解析知识都不再出现', async () => {
    /*
      这三块同源于 coverage-evidence-v1 的解析产物。真实产品上六维里好几维是 0 分，
      不是产品不好，是资料里没有这类信息——"他们很严谨的，你不能给他假的数据"。
      2026-09-14 决定整块从前台隐藏：算法、接口、落库都没动，只是不展示。
      封面图不在此列，继续展示。
    */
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

    expect(await screen.findByRole('heading', { name: '精密齿板' })).toBeTruthy()
    expect(screen.getByRole('img', { name: '精密齿板封面图' })).toBeTruthy()

    expect(screen.queryByRole('img', { name: '六维评分雷达图' })).toBeNull()
    expect(screen.queryByText('产品简介 / 产品定位')).toBeNull()
    expect(screen.queryByText('已解析知识')).toBeNull()
    // 评分接口连问都不该问了——问了也没有地方渲染。
    expect(getProductDimensionScores).not.toHaveBeenCalled()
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

  it('「添加资料」只有一个入口；「生成内容资产」已经搬到一级页卡片上', async () => {
    /*
      曾经主操作区也放过一个同名「添加资料」，两个同名按钮同屏，读者要先判断它们是不是
      同一件事。入口留在「产品资料」区块标题行：紧挨着资料列表，是找它的人本来就会去的地方。

      「生成内容资产」则整颗搬到了一级页的产品卡片——用户不该为了生成内容先点进这一页。
      这一页收敛后只剩：档案头 + 产品资料列表 + 上传浮层 + 删除产品。
    */
    render(
      <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
        <Routes>
          <Route path="/products/:id" element={<ProductDetail />} />
        </Routes>
      </MemoryRouter>,
    )

    await screen.findByRole('heading', { name: '精密齿板' })
    expect(screen.getAllByRole('button', { name: '添加资料' }).length).toBe(1)
    expect(screen.queryByRole('button', { name: '生成内容资产' })).toBeNull()
    // 删除产品反过来只留在这一页：一级页卡片上的删除紧挨着整张卡的点击区，太容易误触。
    expect(screen.getByRole('button', { name: '删除产品' })).toBeTruthy()
    // 旧文案承诺的是"选完就传"，那条行为已经改掉了。
    expect(document.body.textContent).not.toContain('资料会直接归入当前产品')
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

/*
  真机现象：加第二份资料时「N 份资料」实时跟着变，「N 条知识点」却一直停在进页面那一刻的
  数字，非得手动刷新页面才更新。

  原因是这一页的 ProductView 只在进页面时读一次（外层 useEffect([id]) 的那次 getProduct），
  而上传后跑的轮询是 refreshFiles——它只刷资料列表和解析任务，从不重读产品本身。
  「N 份资料」来自被刷新的文件列表，「N 条知识点」来自那份再没更新过的 ProductView。
*/
it('第二份资料解析完成后知识点数跟着变，不用手动刷新页面', async () => {
  vi.mocked(getProduct).mockResolvedValue({
    id: PRODUCT_ID, name: '精密齿板', description: '产品说明', status: 'ACTIVE',
    knowledgePointCount: 15, sourceFileCount: 1, version: 1, createdAt: NOW, updatedAt: NOW,
  })
  render(
    <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
      <Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes>
    </MemoryRouter>,
  )
  expect(await screen.findByText('15')).toBeTruthy()

  const SECOND_FILE_ID = '44444444-4444-4444-8444-444444444444'
  const SECOND_JOB_ID = '55555555-5555-4555-8555-555555555555'
  vi.mocked(listProductFiles).mockResolvedValue({
    items: [
      { id: FILE_ID, productId: PRODUCT_ID, originalName: 'manual.pdf', status: 'PARSED' },
      { id: SECOND_FILE_ID, productId: PRODUCT_ID, originalName: 'supplement.docx', status: 'PARSED' },
    ] as never,
    nextCursor: null,
  })
  const succeededJob = (id: string, productFileId: string) => ({
    id, productFileId, type: 'product.prepare-evidence.v2', status: 'SUCCEEDED',
    generation: 0, attempts: 1, progress: 100, errorCode: null, createdAt: NOW, updatedAt: NOW,
    result: { productId: PRODUCT_ID, productFileId, businessOutcome: 'COMPLETE', blocks: [] },
  })
  vi.mocked(listProductParseJobs).mockResolvedValue({
    items: [succeededJob(JOB_ID, FILE_ID), succeededJob(SECOND_JOB_ID, SECOND_FILE_ID)] as never,
    nextCursor: null,
  })
  vi.mocked(getProduct).mockResolvedValue({
    id: PRODUCT_ID, name: '精密齿板', description: '产品说明', status: 'ACTIVE',
    knowledgePointCount: 24, sourceFileCount: 2, version: 1, createdAt: NOW, updatedAt: NOW,
  })

  // 「份资料」会跟着文件列表走——真机上这一半本来就是对的。
  expect(await screen.findByText('2', {}, { timeout: 5_000 })).toBeTruthy()
  // 「条知识点」才是回归点：它必须在同一次轮询里跟上，而不是等用户按刷新。
  expect(await screen.findByText('24', {}, { timeout: 5_000 })).toBeTruthy()
}, 15_000)

/*
  真机现象：封面图区一直写着「生成失败」，等五六分钟也不会变。

  不是慢，是失败一次就是终身失败：服务端 claimInitial 用 createMany({ skipDuplicates })
  且要求两行都是新建的，avatar/cover 行一旦存在（哪怕 FAILED）就再也抢不到 claim，
  于是 mode:"initial" 永远不会有第二次尝试。服务端本来就有 mode:"manual" 可以把两行
  重置回 GENERATING，只是前台从没调用过。
*/
it('读到封面生成失败时补一次 manual 重生成，且每次进页面至多一次', async () => {
  vi.mocked(getProductProfileImages).mockResolvedValue({
    ok: true, productId: PRODUCT_ID,
    avatar: { status: 'failed', message: '头像生成失败' },
    cover: { status: 'failed', message: '封面图生成失败' },
  } as never)
  render(
    <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
      <Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes>
    </MemoryRouter>,
  )

  await waitFor(() => expect(requestProductProfileImages).toHaveBeenCalledTimes(1))
  expect(requestProductProfileImages).toHaveBeenCalledWith({ id: PRODUCT_ID, name: '精密齿板' }, 'manual')
  // 出图真的坏掉时不能反复打：这一页在读到再次失败后不再补第二次。
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(requestProductProfileImages).toHaveBeenCalledTimes(1)
})

it('已经生成好的封面不会被重新触发', async () => {
  vi.mocked(getProductProfileImages).mockResolvedValue({
    ok: true, productId: PRODUCT_ID,
    avatar: { status: 'ready', mimeType: 'image/png', byteSize: 1, contentPath: '/a', updatedAt: NOW },
    cover: { status: 'ready', mimeType: 'image/png', byteSize: 1, contentPath: '/c', updatedAt: NOW },
  } as never)
  render(
    <MemoryRouter initialEntries={[`/products/${PRODUCT_ID}`]}>
      <Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes>
    </MemoryRouter>,
  )

  await screen.findByRole('heading', { name: '精密齿板' })
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(requestProductProfileImages).not.toHaveBeenCalled()
})
