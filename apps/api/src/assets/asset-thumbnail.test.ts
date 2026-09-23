import { readFileSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { StorageProviderError, type ProviderExecutionContext } from '@aivoya/provider-sdk'
import {
  ASSET_THUMBNAIL_WIDTH,
  assetThumbnailObjectKey,
  isThumbnailableMimeType,
  loadOrRenderAssetThumbnail,
  renderAssetThumbnail,
} from './asset-thumbnail.js'

/**
 * 卡片缩略图。背景：内容资产页原先直接用原图做卡片（海报 PNG 单张约 1.3 MB，一页 12 张 16 MB），
 * 这是首屏慢的最大头。这里守的是：出得来、够小、只生成一次、缓存层坏了也不影响出图。
 */

const SHA = 'a'.repeat(64)
const context = { tenantId: 't', requestId: 'r', signal: new AbortController().signal } as ProviderExecutionContext

/**
 * 一张**真实的**生成海报（800×1000，1.6 MB）。
 * 用合成图做夹具试过两种：周期噪声被 PNG 压到只剩 42 KB、模糊噪声只能压 6.6 倍——
 * 都不像照片级内容，断言就失去意义。真海报实测 1610 KB → 57 KB（28 倍）。
 */
function realPoster(): Uint8Array {
  return new Uint8Array(readFileSync(path.resolve(__dirname, '../../../web/public/content-poster-de.png')))
}

/** 指定尺寸的小图，只用来验证尺寸逻辑。 */
async function solidPng(width: number, height: number): Promise<Uint8Array> {
  return new Uint8Array(await sharp({ create: { width, height, channels: 3, background: '#8a6' } }).png().toBuffer())
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close() } })
}

function fakeStorage(objects: Map<string, Uint8Array>) {
  return {
    getObject: vi.fn(async ({ key }: { key: string }) => {
      const bytes = objects.get(key)
      if (!bytes) throw new StorageProviderError('STORAGE_NOT_FOUND', false)
      return streamOf(bytes)
    }),
    putObject: vi.fn(async ({ key, body }: { key: string; body: Uint8Array }) => {
      objects.set(key, body)
      return { key, size: BigInt(body.byteLength), etag: undefined, contentType: 'image/webp', lastModified: undefined, metadata: {} }
    }),
  }
}

describe('缩略图渲染', () => {
  it('真实海报：输出 480px 宽的 WebP，体积比原图小一个数量级以上', async () => {
    const original = realPoster()
    const thumbnail = await renderAssetThumbnail(original)

    const meta = await sharp(thumbnail).metadata()
    expect(meta.format).toBe('webp')
    expect(meta.width).toBe(ASSET_THUMBNAIL_WIDTH)
    // 保持比例：800×1000 → 480×600。
    expect(meta.height).toBe(600)
    expect(thumbnail.byteLength * 10).toBeLessThan(original.byteLength)
  })

  it('原图比 480 还窄时不放大——放大只会糊', async () => {
    const meta = await sharp(await renderAssetThumbnail(await solidPng(300, 200))).metadata()
    expect(meta.width).toBe(300)
  })

  it('只接受位图作为源，PDF 等交给各自的封面图', () => {
    expect(isThumbnailableMimeType('image/png')).toBe(true)
    expect(isThumbnailableMimeType('image/jpeg')).toBe(true)
    expect(isThumbnailableMimeType('application/pdf')).toBe(false)
    expect(isThumbnailableMimeType(null)).toBe(false)
  })

  it('存储键由源文件哈希决定，并拒绝不是哈希的输入——它会拼进对象路径', () => {
    expect(assetThumbnailObjectKey(SHA)).toMatch(new RegExp(`/${SHA}\\.webp$`, 'u'))
    expect(() => assetThumbnailObjectKey('../../etc/passwd')).toThrow()
  })
})

describe('取缩略图：先查缓存，未命中再生成并写回', () => {
  it('首次访问从原图生成，并写回对象存储', async () => {
    const objects = new Map([['originals/poster.png', realPoster()]])
    const storage = fakeStorage(objects)

    const bytes = await loadOrRenderAssetThumbnail(storage, context, { key: 'originals/poster.png', sha256: SHA })

    expect((await sharp(bytes).metadata()).format).toBe('webp')
    expect(storage.putObject).toHaveBeenCalledTimes(1)
    expect(objects.has(assetThumbnailObjectKey(SHA))).toBe(true)
  })

  it('第二次直接读缓存，不再读原图、不再生成', async () => {
    const objects = new Map([['originals/poster.png', realPoster()]])
    const storage = fakeStorage(objects)
    await loadOrRenderAssetThumbnail(storage, context, { key: 'originals/poster.png', sha256: SHA })
    storage.getObject.mockClear()
    storage.putObject.mockClear()

    await loadOrRenderAssetThumbnail(storage, context, { key: 'originals/poster.png', sha256: SHA })

    expect(storage.getObject).toHaveBeenCalledTimes(1)
    expect(storage.getObject).toHaveBeenCalledWith({ key: assetThumbnailObjectKey(SHA) }, context)
    expect(storage.putObject).not.toHaveBeenCalled()
  })

  it('写回失败不影响这次出图——缓存层的问题不能让用户看不到图', async () => {
    const objects = new Map([['originals/poster.png', realPoster()]])
    const storage = fakeStorage(objects)
    storage.putObject.mockRejectedValueOnce(new Error('bucket read-only'))

    const bytes = await loadOrRenderAssetThumbnail(storage, context, { key: 'originals/poster.png', sha256: SHA })

    expect(bytes.byteLength).toBeGreaterThan(0)
  })

  it('原图不存在时如实报错，而不是回一张空图', async () => {
    const storage = fakeStorage(new Map())

    await expect(loadOrRenderAssetThumbnail(storage, context, { key: 'missing.png', sha256: SHA }))
      .rejects.toBeInstanceOf(StorageProviderError)
  })

  it('查缓存遇到「不存在」以外的错误时不去重新生成——那可能是权限或存储故障', async () => {
    const storage = fakeStorage(new Map())
    storage.getObject.mockRejectedValueOnce(new StorageProviderError('STORAGE_ACCESS_DENIED' as never, false))

    await expect(loadOrRenderAssetThumbnail(storage, context, { key: 'originals/poster.png', sha256: SHA }))
      .rejects.toBeInstanceOf(StorageProviderError)
    expect(storage.getObject).toHaveBeenCalledTimes(1)
  })
})
