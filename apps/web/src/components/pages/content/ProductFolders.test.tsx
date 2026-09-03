// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'

import { ProductFolders, UNCLASSIFIED_PRODUCT, ASSET_DRAG_MIME } from './ProductFolders'
import { countByProduct } from './countByProduct'
import { PRODUCTS } from '@/data/mock'
import {
  addAnalyzedProduct, removeAnalyzedProduct, EMPTY_KNOWLEDGE, type AnalyzedProduct,
} from '@/lib/products/analyzed-store'
import type { ContentAsset } from './data'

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

afterEach(() => {
  cleanup()
  while (seededAnalyzed.length > 0) removeAnalyzedProduct(seededAnalyzed.pop()!)
})

/** 构造一条最小合法资产（只需 productId 影响聚合，其它字段占位） */
function makeAsset(id: string, productId?: string): ContentAsset {
  return {
    id,
    type: 'copy',
    title: `资产-${id}`,
    channel: 'email',
    market: '德国',
    language: '德语',
    ...(productId !== undefined ? { productId } : {}),
    usage: 0,
    perf: 'x',
    adoption: 0,
    updated: '2025-01-01',
    evidence: [],
    created: '2025-01-01 00:00',
  }
}

/** 已知输入：gear×3, buckle×1, busbar×2, mold×0 */
const KNOWN: readonly ContentAsset[] = [
  makeAsset('g1', 'gear'),
  makeAsset('g2', 'gear'),
  makeAsset('g3', 'gear'),
  makeAsset('bk1', 'buckle'),
  makeAsset('bb1', 'busbar'),
  makeAsset('bb2', 'busbar'),
]

/** 取某产品文件夹按钮上显示的计数数字（"N 份资产" -> N） */
function folderCount(name: string): number {
  const btn = screen.getByTitle(name)
  const txt = within(btn).getByText(/份资产/).textContent ?? ''
  return Number(txt.replace(/[^\d]/g, ''))
}

/** 文件夹网格里所有按钮的 title 顺序（含「全部资产」） */
function folderOrder(): string[] {
  const grid = screen.getByTitle('全部资产').parentElement!
  return [...grid.querySelectorAll('button')].map((b) => b.title)
}

describe('countByProduct（动态聚合）', () => {
  it('每个实际出现的 productId 都有真实计数；未出现的 id 不占键', () => {
    const { counts, unclassified } = countByProduct(KNOWN)
    expect(counts.gear).toBe(3)
    expect(counts.buckle).toBe(1)
    expect(counts.busbar).toBe(2) // 真实统计，非写死
    expect('mold' in counts).toBe(false) // 未出现的 id 不在 counts 里
    expect(unclassified).toBe(0)
  })

  it('空列表 -> counts 为空对象，unclassified 为 0', () => {
    const { counts, unclassified } = countByProduct([])
    expect(counts).toEqual({})
    expect(unclassified).toBe(0)
  })

  it('回归：同一动态 productId 多张资产聚成一条计数', () => {
    const assets = [makeAsset('a1', 'analyzed-x'), makeAsset('a2', 'analyzed-x'), makeAsset('a3', 'analyzed-x')]
    const { counts, unclassified } = countByProduct(assets)
    expect(counts['analyzed-x']).toBe(3)
    expect(unclassified).toBe(0)
  })

  it('仅空/缺失 productId 归入未归类；未知但非空的 id 拥有自己的计数', () => {
    const assets = [makeAsset('x', 'ghost'), makeAsset('y', ''), makeAsset('z', undefined), makeAsset('g', 'gear')]
    const { counts, unclassified } = countByProduct(assets)
    expect(counts.gear).toBe(1)
    expect(counts.ghost).toBe(1) // 未知 id 不再掉进未归类
    expect(unclassified).toBe(2) // 只有 '' 和 undefined
  })

  it('对抗：__proto__/constructor 作为 productId 不撞原型链，计数仍为数字', () => {
    const assets = [makeAsset('p1', '__proto__'), makeAsset('p2', '__proto__'), makeAsset('c1', 'constructor')]
    const { counts, unclassified } = countByProduct(assets)
    expect(counts['__proto__']).toBe(2)
    expect(counts['constructor']).toBe(1)
    expect(unclassified).toBe(0)
  })
})

describe('ProductFolders 渲染与交互', () => {
  it('busbar 文件夹显示的数字 = 输入里 productId===busbar 的条数', () => {
    const expected = KNOWN.filter((a) => a.productId === 'busbar').length
    render(<ProductFolders assets={KNOWN} product="all" onSelect={() => {}} />)
    const busbarName = PRODUCTS.find((p) => p.id === 'busbar')!.name
    expect(folderCount(busbarName)).toBe(expected)
    expect(folderCount(busbarName)).toBe(2)
  })

  it('全部资产文件夹显示总条数', () => {
    render(<ProductFolders assets={KNOWN} product="all" onSelect={() => {}} />)
    expect(folderCount('全部资产')).toBe(KNOWN.length)
  })

  it('0 条资产的 mock 产品文件夹仍渲染且计数为 0', () => {
    render(<ProductFolders assets={KNOWN} product="all" onSelect={() => {}} />)
    const moldName = PRODUCTS.find((p) => p.id === 'mold')!.name
    expect(screen.getByTitle(moldName)).toBeTruthy()
    expect(folderCount(moldName)).toBe(0)
  })

  it('点击产品文件夹调用 onSelect(该 productId)', () => {
    const onSelect = vi.fn()
    render(<ProductFolders assets={KNOWN} product="all" onSelect={onSelect} />)
    fireEvent.click(screen.getByTitle(PRODUCTS.find((p) => p.id === 'busbar')!.name))
    expect(onSelect).toHaveBeenCalledWith('busbar')
  })

  it('再次点击已选中的文件夹 -> onSelect(all)（取消筛选）', () => {
    const onSelect = vi.fn()
    render(<ProductFolders assets={KNOWN} product="busbar" onSelect={onSelect} />)
    fireEvent.click(screen.getByTitle(PRODUCTS.find((p) => p.id === 'busbar')!.name))
    expect(onSelect).toHaveBeenCalledWith('all')
  })

  it('点「全部资产」-> onSelect(all)', () => {
    const onSelect = vi.fn()
    render(<ProductFolders assets={KNOWN} product="busbar" onSelect={onSelect} />)
    fireEvent.click(screen.getByTitle('全部资产'))
    expect(onSelect).toHaveBeenCalledWith('all')
  })

  it('选中的文件夹有高亮态（aria-selected / data-active / pine 边框）', () => {
    render(<ProductFolders assets={KNOWN} product="busbar" onSelect={() => {}} />)
    const busbarBtn = screen.getByTitle(PRODUCTS.find((p) => p.id === 'busbar')!.name)
    expect(busbarBtn.getAttribute('aria-selected')).toBe('true')
    expect(busbarBtn.getAttribute('aria-pressed')).toBe('true')
    expect(busbarBtn.getAttribute('data-active')).toBe('true')
    expect(busbarBtn.className).toContain('border-pine-600')
    // 其它产品不高亮
    const gearBtn = screen.getByTitle(PRODUCTS.find((p) => p.id === 'gear')!.name)
    expect(gearBtn.getAttribute('aria-selected')).toBe('false')
    expect(gearBtn.className).not.toContain('border-pine-600')
  })

  it('未归类文件夹：仅当存在 productId 为空的资产时显示，点击选中 __unclassified__', () => {
    const onSelect = vi.fn()
    const { rerender } = render(<ProductFolders assets={KNOWN} product="all" onSelect={onSelect} />)
    expect(screen.queryByTitle('未归类')).toBeNull()

    rerender(<ProductFolders assets={[...KNOWN, makeAsset('u')]} product="all" onSelect={onSelect} />)
    expect(screen.getByTitle('未归类')).toBeTruthy()
    expect(folderCount('未归类')).toBe(1)

    fireEvent.click(screen.getByTitle('未归类'))
    expect(onSelect).toHaveBeenCalledWith(UNCLASSIFIED_PRODUCT)
  })

  it('未归类文件夹选中态高亮，再次点击 -> onSelect(all)', () => {
    const onSelect = vi.fn()
    const assets = [...KNOWN, makeAsset('u')]
    render(<ProductFolders assets={assets} product={UNCLASSIFIED_PRODUCT} onSelect={onSelect} />)
    const btn = screen.getByTitle('未归类')
    expect(btn.getAttribute('aria-selected')).toBe('true')
    expect(btn.className).toContain('border-pine-600')
    fireEvent.click(btn)
    expect(onSelect).toHaveBeenCalledWith('all')
  })

  it('未知 productId 不再进未归类，而是生成自己的动态文件夹（原始 id 作标签）', () => {
    const onSelect = vi.fn()
    const assets = [...KNOWN, makeAsset('x1', 'ghost'), makeAsset('x2', 'ghost')]
    render(<ProductFolders assets={assets} product="all" onSelect={onSelect} />)
    expect(screen.queryByTitle('未归类')).toBeNull()
    expect(folderCount('ghost')).toBe(2)
    fireEvent.click(screen.getByTitle('ghost'))
    expect(onSelect).toHaveBeenCalledWith('ghost')
  })

  it('回归：同一析微分析 productId 多张资产聚成一个文件夹，标签用 productName，计数正确', () => {
    seedAnalyzed('analyzed-battery', '析微-电池铜排')
    const assets = [
      makeAsset('a1', 'analyzed-battery'),
      makeAsset('a2', 'analyzed-battery'),
      makeAsset('a3', 'analyzed-battery'),
      makeAsset('g1', 'gear'),
    ]
    render(<ProductFolders assets={assets} product="all" onSelect={() => {}} />)
    // 只有一个该产品的文件夹，且计数 = 3
    expect(screen.getAllByTitle('析微-电池铜排')).toHaveLength(1)
    expect(folderCount('析微-电池铜排')).toBe(3)
    expect(screen.queryByTitle('analyzed-battery')).toBeNull() // 不展示原始 id
    expect(screen.queryByTitle('未归类')).toBeNull()
  })

  it('回归：析微分析产品即使 0 资产也显示文件夹（资料库有、内容资产也找得到）', () => {
    seedAnalyzed('analyzed-dahua', '大华云台摄像机')
    render(<ProductFolders assets={KNOWN} product="all" onSelect={() => {}} />)
    const folder = screen.getByTitle('大华云台摄像机')
    expect(folder).toBeTruthy()
    expect(folderCount('大华云台摄像机')).toBe(0)
  })

  it('拖拽资产到文件夹 → 回调 onAssetDrop(assetId, 目标 productId)；拖到未归类 → UNCLASSIFIED_PRODUCT', () => {
    const onAssetDrop = vi.fn()
    render(<ProductFolders assets={KNOWN} product="all" onSelect={() => {}} onAssetDrop={onAssetDrop} />)
    const gearName = PRODUCTS.find((p) => p.id === 'gear')!.name
    const dataTransfer = {
      types: [ASSET_DRAG_MIME],
      getData: (t: string) => (t === ASSET_DRAG_MIME ? 'asset-drag-1' : ''),
      set dropEffect(_v: string) {},
    }
    fireEvent.dragOver(screen.getByTitle(gearName), { dataTransfer })
    fireEvent.drop(screen.getByTitle(gearName), { dataTransfer })
    expect(onAssetDrop).toHaveBeenCalledWith('asset-drag-1', 'gear')
  })

  it('未传 onAssetDrop 时文件夹不响应拖放（不报错）', () => {
    render(<ProductFolders assets={KNOWN} product="all" onSelect={() => {}} />)
    const gearName = PRODUCTS.find((p) => p.id === 'gear')!.name
    const dataTransfer = { types: [ASSET_DRAG_MIME], getData: () => 'asset-x' }
    // 无 drop 处理器：fireEvent 不应抛错
    fireEvent.drop(screen.getByTitle(gearName), { dataTransfer })
  })

  it('标签解析优先级：mock PRODUCTS > 析微分析产品 > 原始 id', () => {
    seedAnalyzed('gear', '假齿轮名称')
    // 纯析微分析产品用 productName
    seedAnalyzed('analyzed-1', '析微-保温杯')
    const assets = [makeAsset('g', 'gear'), makeAsset('a', 'analyzed-1'), makeAsset('r', 'raw-id-9')]
    render(<ProductFolders assets={assets} product="all" onSelect={() => {}} />)
    expect(screen.getByTitle(PRODUCTS.find((p) => p.id === 'gear')!.name)).toBeTruthy()
    expect(screen.queryByTitle('假齿轮名称')).toBeNull()
    expect(screen.getByTitle('析微-保温杯')).toBeTruthy()
    expect(screen.getByTitle('raw-id-9')).toBeTruthy()
  })

  it('文件夹按资产数倒序排列（全部资产固定最前）', () => {
    seedAnalyzed('analyzed-top', '析微-热销品')
    const assets = [
      makeAsset('g1', 'gear'), makeAsset('g2', 'gear'), makeAsset('g3', 'gear'),
      makeAsset('b1', 'busbar'), makeAsset('b2', 'busbar'),
      makeAsset('k1', 'buckle'),
      makeAsset('t1', 'analyzed-top'), makeAsset('t2', 'analyzed-top'),
      makeAsset('t3', 'analyzed-top'), makeAsset('t4', 'analyzed-top'),
    ]
    render(<ProductFolders assets={assets} product="all" onSelect={() => {}} />)
    expect(folderOrder()).toEqual([
      '全部资产',
      '析微-热销品', // 4
      PRODUCTS.find((p) => p.id === 'gear')!.name, // 3
      PRODUCTS.find((p) => p.id === 'busbar')!.name, // 2
      PRODUCTS.find((p) => p.id === 'buckle')!.name, // 1
      PRODUCTS.find((p) => p.id === 'mold')!.name, // 0
    ])
  })

  it('空资产列表 -> 页面不崩，所有文件夹计数为 0', () => {
    render(<ProductFolders assets={[]} product="all" onSelect={() => {}} />)
    for (const p of PRODUCTS) expect(folderCount(p.name)).toBe(0)
    expect(folderCount('全部资产')).toBe(0)
  })

  it('回归：产品文件夹缩略图取该产品第一份「带 cover」的资产，不限 image/poster 类型', () => {
    // 视频/手册资产同样可能带生成的封面图（mapCanonicalAsset 的 cover 来自 generatedImageArtifactId，
    // 与 type 无关）；此前 ProductFolders 把 cover 挑选限定在 type==='image'||'poster'，
    // 会导致视频/手册产品的文件夹图标永远回退成默认 Layers 图标。
    const videoWithCover: ContentAsset = { ...makeAsset('v1', 'gear'), type: 'video', cover: 'https://cdn.test/video-cover.png' }
    render(<ProductFolders assets={[videoWithCover, ...KNOWN]} product="all" onSelect={() => {}} />)
    const gearBtn = screen.getByTitle(PRODUCTS.find((p) => p.id === 'gear')!.name)
    expect(within(gearBtn).getByRole('img').getAttribute('src')).toBe('https://cdn.test/video-cover.png')
  })

  it('产品下所有资产都没有 cover -> 文件夹回退默认图标，不渲染 img', () => {
    render(<ProductFolders assets={KNOWN} product="all" onSelect={() => {}} />)
    const gearBtn = screen.getByTitle(PRODUCTS.find((p) => p.id === 'gear')!.name)
    expect(within(gearBtn).queryByRole('img')).toBeNull()
  })

  it('快速连续点击不同文件夹 -> 每次 onSelect 携带对应 productId，最后一次为最后点的', () => {
    const onSelect = vi.fn()
    render(<ProductFolders assets={KNOWN} product="all" onSelect={onSelect} />)
    fireEvent.click(screen.getByTitle(PRODUCTS.find((p) => p.id === 'gear')!.name))
    fireEvent.click(screen.getByTitle(PRODUCTS.find((p) => p.id === 'buckle')!.name))
    fireEvent.click(screen.getByTitle(PRODUCTS.find((p) => p.id === 'busbar')!.name))
    expect(onSelect.mock.calls.map((c) => c[0])).toEqual(['gear', 'buckle', 'busbar'])
    expect(onSelect).toHaveBeenLastCalledWith('busbar')
  })
})
