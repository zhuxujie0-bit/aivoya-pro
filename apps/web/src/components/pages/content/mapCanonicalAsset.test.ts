import { describe, expect, it } from 'vitest'
import type { AssetView } from '@aivoya/contracts/assets'

import { mapCanonicalAsset } from './mapCanonicalAsset'

const now = '2026-08-28T10:00:00.000Z'

function baseAsset(overrides: Partial<AssetView> = {}): AssetView {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    folderId: null,
    productId: '22222222-2222-4222-8222-222222222222',
    kind: 'POSTER',
    status: 'PENDING_REVIEW',
    version: 2,
    currentVersion: {
      id: '33333333-3333-4333-8333-333333333333',
      versionNumber: 2,
      title: '德国·汉诺威展位海报',
      body: null,
      language: 'de',
      channel: 'LANDING_PAGE',
      market: '德国',
      targetRole: null,
      mimeType: 'image/png',
      size: '1024',
      sha256: 'a'.repeat(64),
      durationMs: null,
      width: 1200,
      height: 1500,
      generationRecordId: null,
      generationTruth: null,
      createdAt: now,
    },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

describe('mapCanonicalAsset', () => {
  it('maps kind/status/product/updated time truthfully without fabricating performance stats', () => {
    const mapped = mapCanonicalAsset(baseAsset())

    expect(mapped).toMatchObject({
      id: '11111111-1111-4111-8111-111111111111',
      type: 'poster',
      title: '德国·汉诺威展位海报',
      channel: 'landing',
      market: '德国',
      productId: '22222222-2222-4222-8222-222222222222',
      usage: 0,
      adoption: 0,
      evidence: [],
      assetKind: 'POSTER',
      assetStatus: 'PENDING_REVIEW',
      assetVersion: 2,
      mimeType: 'image/png',
    })
    expect(mapped.perf).toBe('海报 · 待审核')
    expect(mapped.updated).toBe('2026-08-28')
  })

  /**
   * 卡片封面一律走缩略图（480px WebP），不再用原图。原先手册封面是整张生成图经 API 透传、
   * 海报要为每张单独请求一次原图下载地址——一页 12 张海报就是 16 MB，外加一轮往返。
   */
  it('带生成封面的资产（手册等）用缩略图地址做卡片封面，而不是透传原图', () => {
    const artifactId = '66666666-6666-4666-8666-666666666666'
    const asset = baseAsset({
      currentVersion: { ...baseAsset().currentVersion, generatedImageArtifactId: artifactId },
    })
    const mapped = mapCanonicalAsset(asset)

    expect(mapped.cover).toBe(`/api/v1/assets/${asset.id}/thumbnail?v=${asset.currentVersion.id}`)
  })

  it('位图版本（海报、图片）直接由列表数据拼出缩略图地址——不用再为每张海报单独请求下载地址', () => {
    const asset = baseAsset({
      kind: 'POSTER',
      currentVersion: { ...baseAsset().currentVersion, mimeType: 'image/png', sha256: 'b'.repeat(64) },
    })

    expect(mapCanonicalAsset(asset).cover).toBe(`/api/v1/assets/${asset.id}/thumbnail?v=${asset.currentVersion.id}`)
  })

  it('地址随版本变化——新版本不会读到浏览器里缓存的旧缩略图', () => {
    const v1 = baseAsset({ currentVersion: { ...baseAsset().currentVersion, mimeType: 'image/png', sha256: 'b'.repeat(64) } })
    const v2 = baseAsset({ currentVersion: { ...v1.currentVersion, id: '77777777-7777-4777-8777-777777777777' } })

    expect(mapCanonicalAsset(v2).cover).not.toBe(mapCanonicalAsset(v1).cover)
  })

  it('既不是位图、也没有生成封面的资产不给封面，卡片退回类型图标', () => {
    const asset = baseAsset({
      currentVersion: { ...baseAsset().currentVersion, mimeType: 'application/pdf', generatedImageArtifactId: null },
    })

    expect(mapCanonicalAsset(asset).cover).toBeUndefined()
  })

  it('does not label DIGITAL_HUMAN as a demo from kind alone', () => {
    const humanA = mapCanonicalAsset(baseAsset({
      id: '44444444-4444-4444-8444-444444444444',
      kind: 'DIGITAL_HUMAN',
    }))
    const humanB = mapCanonicalAsset(baseAsset({
      id: '55555555-5555-4555-8555-555555555555',
      kind: 'DIGITAL_HUMAN',
    }))

    expect(humanA.topBadge).toBeUndefined()
    expect(humanB.topBadge).toBeUndefined()
    expect(mapCanonicalAsset(baseAsset({ kind: 'POSTER' })).topBadge).toBeUndefined()
  })

  it('labels only explicit LOCAL_PLACEHOLDER provenance', () => {
    const base = baseAsset({ kind: 'DIGITAL_HUMAN' })
    expect(mapCanonicalAsset({ ...base, currentVersion: { ...base.currentVersion, generationTruth: 'LOCAL_PLACEHOLDER' } }).topBadge).toBe('本地占位')
  })

  it('maps COPY body text into previewLines and falls back honestly when market/language/channel are unset', () => {
    const copy = mapCanonicalAsset(baseAsset({
      kind: 'COPY',
      currentVersion: {
        ...baseAsset().currentVersion,
        body: 'line one\nline two\nline three\nline four',
        language: null,
        channel: null,
        market: null,
        mimeType: null,
      },
    }))

    expect(copy.previewLines).toEqual(['line one', 'line two', 'line three'])
    // 空值给空串，由卡片决定整段省略。「未设置」这种占位词不该出现在界面上。
    expect(copy.market).toBe('')
    expect(copy.language).toBe('')
    expect(copy.channel).toBe('general')
  })

  it.each(['en', 'en-US', 'en_us', '英语'])('把英文资产的语言统一显示成中文名', (language) => {
    const mapped = mapCanonicalAsset(baseAsset({ currentVersion: { ...baseAsset().currentVersion, language } }))
    expect(mapped.language).toBe('英语')
  })

  it('keeps the existing language when an English product is not present', () => {
    const mapped = mapCanonicalAsset(baseAsset({ currentVersion: { ...baseAsset().currentVersion, language: 'de-DE' } }))
    expect(mapped.language).toBe('de-DE')
  })

  it('omits productId when the asset is unclassified', () => {
    const mapped = mapCanonicalAsset(baseAsset({ productId: null }))
    expect(mapped.productId).toBeUndefined()
  })

  it('preserves the canonical folder id used by persistent folder filtering', () => {
    const folderId = '66666666-6666-4666-8666-666666666666'
    expect(mapCanonicalAsset(baseAsset({ folderId })).folderId).toBe(folderId)
  })

  it.each([
    ['COPY', 'copy'],
    ['IMAGE', 'image'],
    ['POSTER', 'poster'],
    ['DOCUMENT', 'document'],
    ['VIDEO', 'video'],
    ['DIGITAL_HUMAN', 'dh'],
  ] as const)('maps canonical %s truthfully to %s for the frozen tab filter', (kind, type) => {
    expect(mapCanonicalAsset(baseAsset({ kind })).type).toBe(type)
  })
})
