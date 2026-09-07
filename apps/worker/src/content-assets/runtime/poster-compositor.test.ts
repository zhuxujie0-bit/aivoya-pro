import { deflateSync } from 'node:zlib'

import type { ContentAssetRegionalCopy } from '@aivoya/contracts'
import { describe, expect, it, vi } from 'vitest'

import { createPosterCompositor } from './poster-compositor.js'

/** A real, decodable RGB PNG (not just the 8-byte signature) — the real compose-poster.py script
 * actually opens this with Pillow, so a signature-only fixture (as used by the offline provider
 * tests) would not do here. */
function realPng(width: number, height: number, rgb: readonly [number, number, number]): Uint8Array {
  const crcTable = ((): number[] => {
    const table: number[] = []
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c >>> 0
    }
    return table
  })()
  const crc32 = (data: Uint8Array): number => {
    let c = 0xffffffff
    for (const byte of data) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const typeBytes = Buffer.from(type, 'ascii')
    const body = Buffer.concat([typeBytes, data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), out.length - 4)
    return out
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc(height * (1 + width * 3))
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width * 3)
    raw[rowStart] = 0
    for (let x = 0; x < width; x += 1) {
      const p = rowStart + 1 + x * 3
      raw[p] = rgb[0]; raw[p + 1] = rgb[1]; raw[p + 2] = rgb[2]
    }
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Uint8Array.from(Buffer.concat([
    signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]))
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

function fakeCopy(overrides?: Partial<{ title: string; summary: string; features: string[] }>): ContentAssetRegionalCopy {
  const block = (text: string) => ({ claimStrength: 'SOFT' as const, text, evidenceBlockIds: [] })
  return {
    schemaVersion: 'content-asset-regional-copy/1',
    locale: 'zh-CN',
    profileReviewStatus: 'PENDING_REVIEW',
    inputFingerprint: 'a'.repeat(64),
    semanticOutputFingerprint: 'b'.repeat(64),
    sourceProfileFingerprint: 'c'.repeat(64),
    regionProfileVersion: 'zh/1',
    promptProfileVersion: 'copy-prompt/1',
    modelProfileVersion: 'copy/1',
    immutableFacts: [],
    title: block(overrides?.title ?? '工业级精密齿轮组件'),
    summary: block(overrides?.summary ?? '为高负载产线打造的耐磨齿轮，长期运转仍保持稳定啮合精度。'),
    visibleFeatures: (overrides?.features ?? ['材质：20CrMnTi合金钢', '硬度：HRC58-62', '模数：m2.5'])
      .map((text) => ({ claimStrength: 'HARD' as const, text, evidenceBlockIds: [] })),
    disclaimer: block('内容仅基于图片证据。'),
    cta: block('联系我们了解更多。'),
  }
}

describe('createPosterCompositor (real Python/Pillow subprocess)', () => {
  it('composes a real, decodable poster PNG taller than the source image, in both locales', async () => {
    const compositor = createPosterCompositor()
    const source = realPng(320, 320, [90, 110, 140])

    for (const locale of ['zh-CN', 'en-US'] as const) {
      const bytes = await compositor.compose({
        locale,
        productImage: { bytes: source, mimeType: 'image/png' },
        copy: fakeCopy(locale === 'en-US'
          ? { title: 'Precision Industrial Gear Assembly', summary: 'Built for high-load lines; holds meshing accuracy over long runs.', features: ['Material: 20CrMnTi alloy steel', 'Hardness: HRC58-62'] }
          : undefined),
        signal: new AbortController().signal,
      })

      expect(bytes.length).toBeGreaterThan(source.length)
      expect(bytes[0]).toBe(0x89)
      expect(bytes[1]).toBe(0x50)
      expect(bytes[2]).toBe(0x4e)
      expect(bytes[3]).toBe(0x47)
      const dimensions = pngDimensions(bytes)
      expect(dimensions.width).toBe(320)
      expect(dimensions.height).toBeGreaterThan(320)
    }
  }, 30_000)

  it('fails closed (throws, never a placeholder) when the source image mime type is not PNG', async () => {
    const compositor = createPosterCompositor()

    await expect(compositor.compose({
      locale: 'zh-CN',
      productImage: { bytes: realPng(64, 64, [1, 2, 3]), mimeType: 'image/jpeg' as unknown as 'image/png' },
      copy: fakeCopy(),
      signal: new AbortController().signal,
    })).rejects.toThrow('CONTENT_ASSET_POSTER_IMAGE_TYPE_UNSUPPORTED')
  })

  it('fails closed when the regional copy has no title or summary text', async () => {
    const compositor = createPosterCompositor()

    await expect(compositor.compose({
      locale: 'zh-CN',
      productImage: { bytes: realPng(64, 64, [1, 2, 3]), mimeType: 'image/png' },
      copy: fakeCopy({ title: '   ' }),
      signal: new AbortController().signal,
    })).rejects.toThrow('CONTENT_ASSET_POSTER_TEXT_MISSING')
  })

  it('fails closed (throws, never a placeholder) when the Python interpreter cannot be found', async () => {
    const sensitiveKey = 'sk-test-SHOULD-NOT-LEAK'
    const sensitivePath = `/nonexistent/${sensitiveKey}-假正文-python3`
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const compositor = createPosterCompositor({ pythonBin: sensitivePath })

    await expect(compositor.compose({
      locale: 'zh-CN',
      productImage: { bytes: realPng(64, 64, [1, 2, 3]), mimeType: 'image/png' },
      copy: fakeCopy(),
      signal: new AbortController().signal,
    })).rejects.toThrow('CONTENT_ASSET_POSTER_COMPOSE_FAILED')
    const logged = consoleError.mock.calls.flat().map(String).join(' ')
    expect(logged).toContain('"reason":"UNKNOWN_POSTER_COMPOSE"')
    expect(logged).not.toContain(sensitiveKey)
    expect(logged).not.toContain('假正文')
    consoleError.mockRestore()
  })

  it('fails closed when the source image is not a decodable image (script exits non-zero)', async () => {
    const compositor = createPosterCompositor()

    await expect(compositor.compose({
      locale: 'zh-CN',
      productImage: { bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]), mimeType: 'image/png' },
      copy: fakeCopy(),
      signal: new AbortController().signal,
    })).rejects.toThrow('CONTENT_ASSET_POSTER_COMPOSE_FAILED')
  })
})
