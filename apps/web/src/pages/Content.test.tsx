// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'

import Content from './Content'
import { PRODUCTS } from '@/data/mock'
import type { MediaAssetDto, MediaFolderDto } from '@/lib/media/client'
import {
  addAnalyzedProduct, removeAnalyzedProduct, EMPTY_KNOWLEDGE, type AnalyzedProduct,
} from '@/lib/products/analyzed-store'
import { toast } from 'sonner'

vi.mock('framer-motion', async () => {
  const React = await import('react')
  const Motion = new Proxy({}, {
    get: (_t, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const k of ['initial', 'animate', 'exit', 'transition', 'whileInView', 'viewport', 'layout', 'layoutId']) delete props[k]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  })
  return { AnimatePresence: ({ children }: { children: React.ReactNode }) => children, motion: Motion, useInView: () => false }
})

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  Toaster: () => null,
}))

const json = (data: unknown) => ({ ok: true, json: async () => data }) as unknown as Response

/** 服务器 DTO：type/copy 便于渲染，productId 决定归组 */
function dto(id: string, productId: string | null): MediaAssetDto {
  return {
    id,
    type: 'copy',
    title: `资产标题-${id}`,
    prompt: '',
    productId,
    market: '德国',
    channel: 'email',
    role: '采购',
    status: 'done',
    textContent: null,
    mimeType: null,
    demo: false,
    createdAt: '2025-01-10T00:00:00.000Z',
  }
}

/** gear×2, busbar×1（client 的 demo 注入只在空列表时发生，这里不会触发） */
const SERVER_ASSETS: MediaAssetDto[] = [
  dto('g1', 'gear'),
  dto('g2', 'gear'),
  dto('bb1', 'busbar'),
]

const seededAnalyzed: string[] = []

/** 向析微分析产品仓库塞一条记录（afterEach 统一清理） */
function seedAnalyzed(id: string, productName: string) {
  const record: AnalyzedProduct = {
    id,
    productName,
    confidence: 90,
    summary: '',
    knowledge: EMPTY_KNOWLEDGE,
    knowledgeCount: 0,
    fileName: 'seed.png',
    analyzedAt: '2025-01-01T00:00:00.000Z',
  }
  addAnalyzedProduct(record)
  seededAnalyzed.push(id)
}

beforeEach(() => {
  vi.stubEnv('VITE_API_BASE_URL', '')
  vi.stubGlobal('fetch', vi.fn(async () => json({ ok: true, assets: SERVER_ASSETS })))
})

afterEach(() => {
  cleanup()
  while (seededAnalyzed.length > 0) removeAnalyzedProduct(seededAnalyzed.pop()!)
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

const busbarName = PRODUCTS.find((p) => p.id === 'busbar')!.name
const gearName = PRODUCTS.find((p) => p.id === 'gear')!.name

async function renderContent() {
  render(<MemoryRouter><Content /></MemoryRouter>)
  await waitFor(() => expect(screen.getByTitle(busbarName)).toBeTruthy())
}

function folderCount(name: string): number {
  const btn = screen.getByTitle(name)
  const txt = within(btn).getByText(/份资产/).textContent ?? ''
  return Number(txt.replace(/[^\d]/g, ''))
}

describe('Content 产品文件夹视图（集成）', () => {
  it('文件夹计数 = 真实 productId 聚合（gear=2, busbar=1）', async () => {
    await renderContent()
    expect(folderCount(gearName)).toBe(2)
    expect(folderCount(busbarName)).toBe(1)
  })

  it('点击 busbar 文件夹 -> 资产网格只剩 busbar 资产（gear 卡片消失）', async () => {
    await renderContent()
    // 初始：gear 与 busbar 资产都在
    expect(screen.getByText('资产标题-g1')).toBeTruthy()
    expect(screen.getByText('资产标题-bb1')).toBeTruthy()

    fireEvent.click(screen.getByTitle(busbarName))

    await waitFor(() => expect(screen.queryByText('资产标题-g1')).toBeNull())
    expect(screen.queryByText('资产标题-g2')).toBeNull()
    expect(screen.getByText('资产标题-bb1')).toBeTruthy()
  })

  it('文件夹选中与 FilterBar 下拉联动（选中态高亮）', async () => {
    await renderContent()
    fireEvent.click(screen.getByTitle(busbarName))
    await waitFor(() => {
      const btn = screen.getByTitle(busbarName)
      expect(btn.getAttribute('aria-selected')).toBe('true')
      expect(btn.className).toContain('border-pine-600')
    })
    // 共享同一 product state：产品筛选 chip 出现
    expect(screen.getAllByText(busbarName).length).toBeGreaterThanOrEqual(1)
  })

  it('再次点击选中的文件夹 -> 恢复显示所有资产', async () => {
    await renderContent()
    fireEvent.click(screen.getByTitle(busbarName))
    await waitFor(() => expect(screen.queryByText('资产标题-g1')).toBeNull())

    fireEvent.click(screen.getByTitle(busbarName)) // 取消
    await waitFor(() => expect(screen.getByText('资产标题-g1')).toBeTruthy())
    expect(screen.getByText('资产标题-bb1')).toBeTruthy()
  })

  it('点「全部资产」-> 恢复显示所有资产', async () => {
    await renderContent()
    fireEvent.click(screen.getByTitle(busbarName))
    await waitFor(() => expect(screen.queryByText('资产标题-g1')).toBeNull())

    fireEvent.click(screen.getByTitle('全部资产'))
    await waitFor(() => expect(screen.getByText('资产标题-g1')).toBeTruthy())
  })

  it('0 条资产的产品（mold）文件夹仍显示，点进去是空状态不报错', async () => {
    await renderContent()
    const moldName = PRODUCTS.find((p) => p.id === 'mold')!.name
    expect(folderCount(moldName)).toBe(0)

    fireEvent.click(screen.getByTitle(moldName))
    await waitFor(() => expect(screen.getByText('没有匹配的内容资产')).toBeTruthy())
  })

  it('未知 productId -> 生成自己的动态文件夹（原始 id 作标签），不再归入未归类', async () => {
    // 直接在服务端数据里放一条未知 productId 的资产（不依赖 client 的演示注入，
    // 注入只在空列表时发生）
    vi.mocked(fetch).mockImplementation(async () =>
      json({ ok: true, assets: [...SERVER_ASSETS, dto('x1', 'unknown-product')] }))
    await renderContent()
    expect(screen.queryByTitle('未归类')).toBeNull()
    expect(screen.getByTitle('unknown-product')).toBeTruthy()
    expect(folderCount('unknown-product')).toBe(1)

    // 点击后网格只剩该资产，chip 标签回退为原始 id（文件夹 + chip 至少 2 处出现）
    fireEvent.click(screen.getByTitle('unknown-product'))
    await waitFor(() => expect(screen.queryByText('资产标题-g1')).toBeNull())
    expect(screen.getByText('资产标题-x1')).toBeTruthy()
    expect(screen.getAllByText('unknown-product').length).toBeGreaterThanOrEqual(2)
  })

  it('productId 为空 -> 归入未归类文件夹，点击后网格只剩未归类资产，chip 显示「未归类」', async () => {
    vi.mocked(fetch).mockImplementation(async () =>
      json({ ok: true, assets: [...SERVER_ASSETS, dto('n1', null)] }))
    await renderContent()
    expect(screen.getByTitle('未归类')).toBeTruthy()
    expect(folderCount('未归类')).toBe(1)

    fireEvent.click(screen.getByTitle('未归类'))
    await waitFor(() => expect(screen.queryByText('资产标题-g1')).toBeNull())
    expect(screen.queryByText('资产标题-bb1')).toBeNull()
    expect(screen.getByText('资产标题-n1')).toBeTruthy()
    // chip 也显示「未归类」（文件夹 + chip 至少 2 处）
    expect(screen.getAllByText('未归类').length).toBeGreaterThanOrEqual(2)

    // 再次点击取消筛选
    fireEvent.click(screen.getByTitle('未归类'))
    await waitFor(() => expect(screen.getByText('资产标题-g1')).toBeTruthy())
  })

  it('回归：同一析微分析 productId 多张资产聚成一个文件夹，标签用 productName 且计数正确', async () => {
    seedAnalyzed('analyzed-battery', '析微-电池铜排')
    vi.mocked(fetch).mockImplementation(async () =>
      json({ ok: true, assets: [dto('a1', 'analyzed-battery'), dto('a2', 'analyzed-battery'), dto('g1', 'gear')] }))
    render(<MemoryRouter><Content /></MemoryRouter>)
    await waitFor(() => expect(screen.getByTitle('析微-电池铜排')).toBeTruthy())

    // 聚成一个文件夹，计数 = 2，不落入未归类
    expect(screen.getAllByTitle('析微-电池铜排')).toHaveLength(1)
    expect(folderCount('析微-电池铜排')).toBe(2)
    expect(screen.queryByTitle('未归类')).toBeNull()

    // 点击后网格只剩该产品资产；chip 标签解析为 productName（文件夹 + chip 至少 2 处）
    fireEvent.click(screen.getByTitle('析微-电池铜排'))
    await waitFor(() => expect(screen.queryByText('资产标题-g1')).toBeNull())
    expect(screen.getByText('资产标题-a1')).toBeTruthy()
    expect(screen.getByText('资产标题-a2')).toBeTruthy()
    expect(screen.getAllByText('析微-电池铜排').length).toBeGreaterThanOrEqual(2)
  })

  it('chip 标签优先级：mock PRODUCTS 名称优先于析微分析产品', async () => {
    // 析微分析仓库里存在与 mock id 冲突的记录时，仍显示 PRODUCTS 名称
    seedAnalyzed('busbar', '假铜排名称')
    await renderContent()
    fireEvent.click(screen.getByTitle(busbarName))
    await waitFor(() => expect(screen.queryByText('资产标题-g1')).toBeNull())
    expect(screen.getAllByText(busbarName).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText('假铜排名称')).toBeNull()
  })

  it('快速连续点击不同文件夹 -> 最终筛选到最后点的那个', async () => {
    await renderContent()
    fireEvent.click(screen.getByTitle(gearName))
    fireEvent.click(screen.getByTitle(busbarName))
    await waitFor(() => {
      expect(screen.getByText('资产标题-bb1')).toBeTruthy()
      expect(screen.queryByText('资产标题-g1')).toBeNull()
    })
    expect(screen.getByTitle(busbarName).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTitle(gearName).getAttribute('aria-selected')).toBe('false')
  })

  it('不破坏现有 Tabs：切到「图片」Tab 仍工作', async () => {
    await renderContent()
    expect(screen.getByRole('heading', { name: '内容资产' })).toBeTruthy()
    const imageTab = screen.getByRole('button', { name: /图片/ })
    fireEvent.click(imageTab)
    // copy 资产在图片 Tab 下应消失
    await waitFor(() => expect(screen.queryByText('资产标题-g1')).toBeNull())
  })

  it('从 AI 生成菜单打开 canonical 产品内容套装流程', async () => {
    await renderContent()

    fireEvent.pointerDown(screen.getByRole('button', { name: /AI 生成内容/u }), {
      button: 0,
      ctrlKey: false,
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: '产品内容套装' }))

    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(screen.getByRole('heading', { name: '生成内容资产' })).toBeTruthy()
    expect(screen.getByLabelText('产品')).toBeTruthy()
    expect(screen.queryByText(/prompt|模型|参数/iu)).toBeNull()
  })

  it('AI 生成菜单不再显示与真实生成流重叠的旧条目', async () => {
    await renderContent()

    fireEvent.pointerDown(screen.getByRole('button', { name: /AI 生成内容/u }), {
      button: 0,
      ctrlKey: false,
    })

    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      '产品内容套装',
      '产品手册',
      '英文海报',
      '工厂巡礼',
      '数字人讲解',
      '营销文案',
      '产品图',
      '视频脚本',
    ])
  })

  it('从 AI 生成菜单直达「数字人讲解」，对应生成类型已预选', async () => {
    await renderContent()

    fireEvent.pointerDown(screen.getByRole('button', { name: /AI 生成内容/u }), {
      button: 0,
      ctrlKey: false,
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: '数字人讲解' }))

    expect(await screen.findByRole('dialog')).toBeTruthy()
    const radio = screen.getByRole('radio', { name: /数字人讲解/ })
    expect((radio as HTMLInputElement).checked).toBe(true)
  })
})

/**
 * 自定义文件夹（小类归档，独立于产品大类）持久化：一个路由感知的 stateful fetch，
 * 模拟真实后端对 /api/v1/media/folders 与 PATCH /api/v1/media/assets/:id 的行为
 * （含重名 409），验证 Content.tsx 从本地 state 换成后端后交互仍然工作。
 */
function createFolderAwareFetch(seed: { folders?: MediaFolderDto[]; assets?: MediaAssetDto[] } = {}) {
  let folders: MediaFolderDto[] = seed.folders ? [...seed.folders] : []
  let assets: MediaAssetDto[] = seed.assets ? [...seed.assets] : [...SERVER_ASSETS]
  let counter = 0
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://localhost')
    const method = (init?.method ?? 'GET').toUpperCase()
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}

    if (url.pathname === '/api/v1/media/assets' && method === 'GET') return json({ ok: true, assets })
    if (url.pathname === '/api/v1/media/folders' && method === 'GET') return json({ ok: true, folders })

    if (url.pathname === '/api/v1/media/folders' && method === 'POST') {
      const name = String(body.name ?? '').trim()
      if (folders.some((f) => f.name === name)) {
        return json({ ok: false, error: { message: `文件夹「${name}」已存在。` } })
      }
      counter += 1
      const folder: MediaFolderDto = { id: `folder-${counter}`, name, createdAt: '2025-01-01T00:00:00.000Z' }
      folders = [...folders, folder]
      return json({ ok: true, folder })
    }

    const folderMatch = url.pathname.match(/^\/api\/v1\/media\/folders\/([^/]+)$/)
    if (folderMatch && method === 'PATCH') {
      const id = folderMatch[1]!
      const name = String(body.name ?? '').trim()
      if (folders.some((f) => f.id !== id && f.name === name)) {
        return json({ ok: false, error: { message: `文件夹「${name}」已存在。` } })
      }
      folders = folders.map((f) => (f.id === id ? { ...f, name } : f))
      return json({ ok: true, folder: folders.find((f) => f.id === id) })
    }
    if (folderMatch && method === 'DELETE') {
      const id = folderMatch[1]!
      folders = folders.filter((f) => f.id !== id)
      assets = assets.map((a) => (a.folderId === id ? { ...a, folderId: null } : a))
      return json({ ok: true })
    }

    const assetMatch = url.pathname.match(/^\/api\/v1\/media\/assets\/([^/]+)$/)
    if (assetMatch && method === 'PATCH') {
      const id = assetMatch[1]!
      assets = assets.map((a) => (a.id === id ? { ...a, ...body } : a))
      return json({ ok: true, asset: assets.find((a) => a.id === id) })
    }

    return json({ ok: true, assets })
  }
  return {
    fetch: vi.fn(fetchImpl) as unknown as typeof fetch,
    getFolders: () => folders,
    getAssets: () => assets,
  }
}

describe('自定义文件夹（持久化，独立于产品大类）', () => {
  it('新建文件夹 → 调 POST，出现在「我的文件夹」里且可点击筛选', async () => {
    const mock = createFolderAwareFetch()
    vi.stubGlobal('fetch', mock.fetch)
    await renderContent()

    fireEvent.click(screen.getByRole('button', { name: /新建文件夹/ }))
    const input = await screen.findByPlaceholderText('如:Q1 德国活动素材')
    fireEvent.change(input, { target: { value: 'Q1 德国活动素材' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))

    await waitFor(() => expect(screen.getByText(/Q1 德国活动素材/)).toBeTruthy())
    expect(mock.getFolders()).toHaveLength(1)
    expect(mock.getFolders()[0]!.name).toBe('Q1 德国活动素材')
  })

  it('新建重名文件夹 → 409 被翻译成中文提示，不新增第二条记录', async () => {
    const mock = createFolderAwareFetch({
      folders: [{ id: 'f1', name: '已存在的文件夹', createdAt: '2025-01-01T00:00:00.000Z' }],
    })
    vi.stubGlobal('fetch', mock.fetch)
    await renderContent()
    await waitFor(() => expect(screen.getByText(/已存在的文件夹/)).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: /新建文件夹/ }))
    const input = await screen.findByPlaceholderText('如:Q1 德国活动素材')
    fireEvent.change(input, { target: { value: '已存在的文件夹' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))

    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalled())
    // 用户看到的是中文错误文案，不是裸的 409 状态码。
    const [, options] = vi.mocked(toast.error).mock.calls[0]!
    expect((options as { description?: string })?.description).toContain('已存在')
    expect(mock.getFolders()).toHaveLength(1)
  })

  it('重命名文件夹 → 复用新建弹窗，标签更新为新名称', async () => {
    const mock = createFolderAwareFetch({
      folders: [{ id: 'f1', name: '旧名字', createdAt: '2025-01-01T00:00:00.000Z' }],
    })
    vi.stubGlobal('fetch', mock.fetch)
    await renderContent()
    await waitFor(() => expect(screen.getByText(/旧名字/)).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: '重命名「旧名字」' }))
    const input = await screen.findByPlaceholderText('如:Q1 德国活动素材')
    expect((input as HTMLInputElement).value).toBe('旧名字')
    fireEvent.change(input, { target: { value: '新名字' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.getByText(/新名字/)).toBeTruthy())
    expect(screen.queryByText(/旧名字/)).toBeNull()
    expect(mock.getFolders()[0]!.name).toBe('新名字')
  })

  it('删除文件夹 → 从「我的文件夹」消失，toast 说明资产已回到未分类；资产不被删除', async () => {
    const mock = createFolderAwareFetch({
      folders: [{ id: 'f1', name: '待删除', createdAt: '2025-01-01T00:00:00.000Z' }],
      assets: [{ ...dto('g1', 'gear'), folderId: 'f1' }, dto('g2', 'gear'), dto('bb1', 'busbar')],
    })
    vi.stubGlobal('fetch', mock.fetch)
    await renderContent()
    await waitFor(() => expect(screen.getByText(/待删除/)).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: '删除「待删除」' }))

    await waitFor(() => expect(screen.queryByText(/待删除/)).toBeNull())
    expect(mock.getFolders()).toHaveLength(0)
    // 服务端真的把该文件夹删了，资产还在（只是 folderId 清空）——不是级联删除。
    expect(mock.getAssets().find((a) => a.id === 'g1')).toBeDefined()
    expect(mock.getAssets().find((a) => a.id === 'g1')?.folderId).toBeNull()
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith(expect.stringContaining('已移至未分类'))
  })

  it('批量选中 → 移动到自定义文件夹 → 持久化且视图切到该文件夹', async () => {
    const mock = createFolderAwareFetch({
      folders: [{ id: 'f1', name: '待归类', createdAt: '2025-01-01T00:00:00.000Z' }],
    })
    vi.stubGlobal('fetch', mock.fetch)
    await renderContent()
    await waitFor(() => expect(screen.getByText(/待归类/)).toBeTruthy())
    expect(screen.getByText('资产标题-g1')).toBeTruthy()

    fireEvent.click(screen.getByLabelText('选择 资产标题-g1'))
    fireEvent.pointerDown(screen.getByRole('button', { name: /移动/ }), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole('menuitem', { name: '待归类' }))

    // 移动后视图自动切到该文件夹：刚移入的资产还在，没移入的从视图消失。
    await waitFor(() => {
      expect(screen.getByText('资产标题-g1')).toBeTruthy()
      expect(screen.queryByText('资产标题-g2')).toBeNull()
      expect(screen.queryByText('资产标题-bb1')).toBeNull()
    })
    await waitFor(() => expect(mock.getAssets().find((a) => a.id === 'g1')?.folderId).toBe('f1'))
  })
})
