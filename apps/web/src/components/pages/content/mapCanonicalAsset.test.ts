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

  it('maps the generated image artifact to the authenticated content endpoint', () => {
    const artifactId = '66666666-6666-4666-8666-666666666666'
    const mapped = mapCanonicalAsset(baseAsset({
      currentVersion: { ...baseAsset().currentVersion, generatedImageArtifactId: artifactId },
    }))

    expect(mapped.cover).toBe(`/api/v1/content-assets/artifacts/${artifactId}/content`)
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
