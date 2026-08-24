// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'

import Content from './Content'
import { PRODUCTS } from '@/data/mock'
import type { MediaAssetDto } from '@/lib/media/client'
import {
  addAnalyzedProduct, removeAnalyzedProduct, EMPTY_KNOWLEDGE, type AnalyzedProduct,
} from '@/lib/products/analyzed-store'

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
    expect(screen.getByRole('heading', { name: '产品内容套装' })).toBeTruthy()
    expect(screen.getByLabelText('上传产品图片')).toBeTruthy()
    expect(screen.queryByText(/prompt|模型|参数/iu)).toBeNull()
  })
})
