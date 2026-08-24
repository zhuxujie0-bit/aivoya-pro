// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnalyzedProduct } from './analyzed-store'
import { analyzedToProfile, ANALYZED_FALLBACK_COVER } from '@/components/pages/products/analyzed-card'

const STORAGE_KEY = 'aivoya.analyzedProducts'
const THUMB_NEW = 'data:image/jpeg;base64,NEWTHUMB'
const THUMB_OLD = `data:image/jpeg;base64,${'O'.repeat(5000)}`

/** 每个用例都用全新模块实例（重置内存 cache），模拟真实页面加载 */
async function freshStore() {
  vi.resetModules()
  return await import('./analyzed-store')
}

function makeRecord(overrides: Partial<AnalyzedProduct> = {}): AnalyzedProduct {
  return {
    id: 'analyzed-test-1',
    productName: '测试水泵',
    confidence: 92,
    summary: 'summary',
    knowledge: { facts: ['f1'], advantages: [], benefits: [], roles: [], scenarios: [], limits: [], credibility: [] },
    knowledgeCount: 1,
    fileName: 'pump.png',
    analyzedAt: new Date().toISOString(),
    ...overrides,
  }
}

function storedList(): AnalyzedProduct[] {
  return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]') as AnalyzedProduct[]
}

beforeEach(() => {
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('analyzed-store 缩略图持久化（知识库卡片封面回归）', () => {
  it('分析完成当下：缩略图入库，卡片封面使用上传原图', async () => {
    const store = await freshStore()
    store.addAnalyzedProduct(makeRecord({ thumbnailDataUrl: THUMB_NEW }))

    expect(store.getAnalyzedProduct('analyzed-test-1')?.thumbnailDataUrl).toBe(THUMB_NEW)
    expect(storedList()[0]?.thumbnailDataUrl).toBe(THUMB_NEW)
    const product = store.getAnalyzedProduct('analyzed-test-1')
    expect(product && analyzedToProfile(product).cover).toBe(THUMB_NEW)
  })

  it('浏览器刷新后（重新从 localStorage 加载）：封面仍是上传原图而非 fallback', async () => {
    const before = await freshStore()
    before.addAnalyzedProduct(makeRecord({ thumbnailDataUrl: THUMB_NEW }))

    // 模拟刷新：丢弃模块内存 cache，重新 import → 从 localStorage 重建快照
    const after = await freshStore()
    const restored = after.getAnalyzedProduct('analyzed-test-1')
    expect(restored?.thumbnailDataUrl).toBe(THUMB_NEW)
    expect(restored && analyzedToProfile(restored).cover).toBe(THUMB_NEW)
    expect(restored && analyzedToProfile(restored).cover).not.toBe(ANALYZED_FALLBACK_COVER)
  })

  it('localStorage 配额溢出时只丢「最老」的缩略图，最新产品封面保留（不再一次清空全部）', async () => {
    const store = await freshStore()
    store.addAnalyzedProduct(makeRecord({ id: 'analyzed-old', thumbnailDataUrl: THUMB_OLD }))
    const baselineLen = window.localStorage.getItem(STORAGE_KEY)?.length ?? 0

    // 模拟配额：只允许不超过基线长度的写入（即加新记录后必须淘汰老缩略图才能写进）
    const realSet = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === STORAGE_KEY && String(value).length > baselineLen) {
        throw new DOMException('quota exceeded', 'QuotaExceededError')
      }
      realSet.call(this, key, value)
    })

    store.addAnalyzedProduct(makeRecord({ id: 'analyzed-new', thumbnailDataUrl: THUMB_NEW }))

    // 持久化层：最新记录缩略图保留，最老记录缩略图被淘汰
    const persisted = storedList()
    expect(persisted.find((r) => r.id === 'analyzed-new')?.thumbnailDataUrl).toBe(THUMB_NEW)
    expect(persisted.find((r) => r.id === 'analyzed-old')?.thumbnailDataUrl).toBeUndefined()

    // 内存层（分析完成当下）：两条记录的封面都仍是上传原图
    expect(store.getAnalyzedProduct('analyzed-new')?.thumbnailDataUrl).toBe(THUMB_NEW)
    expect(store.getAnalyzedProduct('analyzed-old')?.thumbnailDataUrl).toBe(THUMB_OLD)
  })

  it('无缩略图的产品（PDF/文本）卡片走占位封面', async () => {
    const store = await freshStore()
    store.addAnalyzedProduct(makeRecord({ id: 'analyzed-pdf', fileName: 'manual.pdf' }))
    const product = store.getAnalyzedProduct('analyzed-pdf')
    expect(product && analyzedToProfile(product).cover).toBe(ANALYZED_FALLBACK_COVER)
  })

  it('makeThumbnailDataUrl 对非图片文件返回 undefined', async () => {
    const store = await freshStore()
    const pdf = new File(['%PDF-1.4'], 'manual.pdf', { type: 'application/pdf' })
    await expect(store.makeThumbnailDataUrl(pdf)).resolves.toBeUndefined()
  })
})
