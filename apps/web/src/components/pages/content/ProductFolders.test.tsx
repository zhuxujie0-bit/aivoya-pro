// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'

import { ProductFolders } from './ProductFolders'
import { countByProduct } from './countByProduct'
import { PRODUCTS } from '@/data/mock'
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

afterEach(cleanup)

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

describe('countByProduct（byte 级真实聚合）', () => {
  it('每个产品的计数 = 输入里该 productId 的真实条数', () => {
    const { counts, unclassified } = countByProduct(KNOWN)
    expect(counts.gear).toBe(3)
    expect(counts.buckle).toBe(1)
    expect(counts.busbar).toBe(2) // 真实统计，非写死
    expect(counts.mold).toBe(0)
    expect(unclassified).toBe(0)
  })

  it('空列表 -> 所有产品计数为 0', () => {
    const { counts, unclassified } = countByProduct([])
    for (const p of PRODUCTS) expect(counts[p.id]).toBe(0)
    expect(unclassified).toBe(0)
  })

  it('未知/空 productId 归入未归类，不计入任何产品', () => {
    const assets = [makeAsset('x', 'nonexistent'), makeAsset('y', ''), makeAsset('z', undefined), makeAsset('g', 'gear')]
    const { counts, unclassified } = countByProduct(assets)
    expect(counts.gear).toBe(1)
    expect(unclassified).toBe(3)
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

  it('0 条资产的产品文件夹仍渲染且计数为 0', () => {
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

  it('未归类文件夹：存在未知 productId 时显示，无则隐藏', () => {
    const { rerender } = render(<ProductFolders assets={KNOWN} product="all" onSelect={() => {}} />)
    expect(screen.queryByTitle('未归类')).toBeNull()
    rerender(<ProductFolders assets={[...KNOWN, makeAsset('u', 'ghost')]} product="all" onSelect={() => {}} />)
    expect(screen.getByTitle('未归类')).toBeTruthy()
    expect(folderCount('未归类')).toBe(1)
  })

  it('空资产列表 -> 页面不崩，所有文件夹计数为 0', () => {
    render(<ProductFolders assets={[]} product="all" onSelect={() => {}} />)
    for (const p of PRODUCTS) expect(folderCount(p.name)).toBe(0)
    expect(folderCount('全部资产')).toBe(0)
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
