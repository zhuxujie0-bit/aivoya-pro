// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'

import { ASSET_DRAG_MIME, ProductFolders, UNCLASSIFIED_PRODUCT } from './ProductFolders'
import { countByProduct } from './countByProduct'
import { addAnalyzedProduct, EMPTY_KNOWLEDGE, removeAnalyzedProduct, type AnalyzedProduct } from '@/lib/products/analyzed-store'
import type { ContentAsset } from './data'

vi.mock('framer-motion', async () => {
  const React = await import('react')
  const Motion = new Proxy({}, {
    get: (_t, tag) => ({ children, ...props }: Record<string, unknown>) => {
      for (const key of ['initial', 'animate', 'exit', 'transition', 'whileInView', 'viewport', 'layout', 'layoutId']) delete props[key]
      return React.createElement(String(tag), props, children as React.ReactNode)
    },
  })
  return { AnimatePresence: ({ children }: { children: React.ReactNode }) => children, motion: Motion, useInView: () => false }
})

const seededAnalyzed: string[] = []
const PRODUCT_NAMES = { gear: '库中产品 A', buckle: '库中产品 B', busbar: '库中产品 C' }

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

function makeAsset(id: string, productId?: string): ContentAsset {
  return {
    id,
    type: 'copy',
    title: `资产-${id}`,
    channel: 'email',
    market: '已填写市场',
    language: '英语',
    ...(productId !== undefined ? { productId } : {}),
    usage: 0,
    perf: '',
    adoption: 0,
    updated: '2025-01-01',
    evidence: [],
    created: '2025-01-01 00:00',
  }
}

const KNOWN: readonly ContentAsset[] = [
  makeAsset('g1', 'gear'), makeAsset('g2', 'gear'), makeAsset('g3', 'gear'),
  makeAsset('bk1', 'buckle'), makeAsset('bb1', 'busbar'), makeAsset('bb2', 'busbar'),
]

function renderFolders(props: Partial<React.ComponentProps<typeof ProductFolders>> = {}) {
  return render(<ProductFolders assets={KNOWN} product="all" onSelect={() => {}} productNames={PRODUCT_NAMES} {...props} />)
}

function folderCount(name: string): number {
  const text = within(screen.getByTitle(name)).getByText(/份资产/).textContent ?? ''
  return Number(text.replace(/[^\d]/g, ''))
}

describe('countByProduct', () => {
  it('只根据实际资产计数，并单独统计未归类', () => {
    const { counts, unclassified } = countByProduct([...KNOWN, makeAsset('u')])
    expect(counts).toEqual({ gear: 3, buckle: 1, busbar: 2 })
    expect(unclassified).toBe(1)
  })

  it('安全处理原型链名称', () => {
    const { counts } = countByProduct([makeAsset('p1', '__proto__'), makeAsset('p2', '__proto__')])
    expect(counts.__proto__).toBe(2)
  })
})

describe('ProductFolders', () => {
  it('仅显示析微产品和资产中实际出现的 productId', () => {
    renderFolders()
    expect(folderCount('库中产品 C')).toBe(2)
    expect(screen.queryByTitle('未产生资产的库中产品')).toBeNull()
  })

  it('析微产品没有资产时仍显示零计数文件夹', () => {
    seedAnalyzed('analyzed-camera', '析微产品')
    renderFolders()
    expect(folderCount('析微产品')).toBe(0)
  })

  it('优先使用真实产品名，其次使用析微产品名', () => {
    seedAnalyzed('gear', '本地名称')
    seedAnalyzed('analyzed-only', '析微名称')
    renderFolders({ assets: [...KNOWN, makeAsset('a1', 'analyzed-only')] })
    expect(screen.getByTitle('库中产品 A')).toBeTruthy()
    expect(screen.queryByTitle('本地名称')).toBeNull()
    expect(screen.getByTitle('析微名称')).toBeTruthy()
  })

  it('未知 productId 形成独立文件夹，不冒充未归类', () => {
    renderFolders({ assets: [...KNOWN, makeAsset('x1', 'unknown-id')] })
    expect(folderCount('unknown-id')).toBe(1)
    expect(screen.queryByTitle('未归类')).toBeNull()
  })

  it('未归类文件夹与选中交互保持可用', () => {
    const onSelect = vi.fn()
    renderFolders({ assets: [...KNOWN, makeAsset('u')], onSelect })
    fireEvent.click(screen.getByTitle('未归类'))
    expect(onSelect).toHaveBeenCalledWith(UNCLASSIFIED_PRODUCT)
  })

  it('点击和拖放都传递真实 productId', () => {
    const onSelect = vi.fn()
    const onAssetDrop = vi.fn()
    renderFolders({ onSelect, onAssetDrop })
    const target = screen.getByTitle('库中产品 C')
    fireEvent.click(target)
    const dataTransfer = { types: [ASSET_DRAG_MIME], getData: () => 'asset-1', set dropEffect(_value: string) {} }
    fireEvent.dragOver(target, { dataTransfer })
    fireEvent.drop(target, { dataTransfer })
    expect(onSelect).toHaveBeenCalledWith('busbar')
    expect(onAssetDrop).toHaveBeenCalledWith('asset-1', 'busbar')
  })

  it('文件夹缩略图来自该产品实际资产', () => {
    const asset = { ...makeAsset('v1', 'gear'), type: 'video' as const, cover: 'https://cdn.test/cover.png' }
    renderFolders({ assets: [asset] })
    expect(within(screen.getByTitle('库中产品 A')).getByRole('img').getAttribute('src')).toBe('https://cdn.test/cover.png')
  })
})
