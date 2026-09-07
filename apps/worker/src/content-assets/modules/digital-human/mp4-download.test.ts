import { readFileSync } from 'node:fs'

import { describe, expect, it, vi } from 'vitest'

import {
  DigitalHumanMp4DownloadError,
  downloadValidatedDigitalHumanMp4 as downloadRaw,
} from './mp4-download.js'

const REAL_MP4 = new Uint8Array(readFileSync(
  new URL('../../fixed/fixtures/factory-tour.mp4', import.meta.url),
))

type DownloadInput = Parameters<typeof downloadRaw>[0]

function download(overrides: Partial<DownloadInput>): Promise<Uint8Array> {
  return downloadRaw({
    videoId: 'video-123',
    videoUrl: 'https://files.heygen.test/video.mp4',
    signal: new AbortController().signal,
    timeoutMs: 1_000,
    allowedHosts: ['files.heygen.test', 'cdn.heygen.test'],
    maxBytes: 20 * 1024,
    maxRedirects: 2,
    ...overrides,
  })
}

function mp4Response(bytes: Uint8Array): Response {
  return new Response(bytes, {
    headers: { 'content-type': 'video/mp4', 'content-length': String(bytes.byteLength) },
  })
}

describe('downloadValidatedDigitalHumanMp4', () => {
  it('downloads a sufficiently large ISO-BMFF MP4 and preserves exact bytes', async () => {
    const bytes = REAL_MP4
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
      expect(new Headers(init?.headers).get('accept')).toBe('video/mp4,application/octet-stream')
      expect(init?.redirect).toBe('manual')
      return mp4Response(bytes)
    })

    await expect(download({
      fetch: fetcher,
    })).resolves.toEqual(bytes)
  })

  it.each([
    REAL_MP4.subarray(0, REAL_MP4.byteLength - 1),
    new Uint8Array(REAL_MP4.byteLength).fill(7),
  ])('rejects truncated or non-MP4 bytes', async (bytes) => {
    await expect(download({
      fetch: vi.fn<typeof fetch>(async () => mp4Response(bytes)),
    })).rejects.toMatchObject({ code: 'DIGITAL_HUMAN_MP4_INVALID', videoId: 'video-123' })
  })

  it.each(['moov', 'mdat'] as const)('requires the %s box from the real MP4', async (boxType) => {
    const bytes = new Uint8Array(REAL_MP4)
    const offset = Buffer.from(bytes).indexOf(boxType, 4, 'ascii')
    expect(offset).toBeGreaterThan(3)
    bytes.set(Buffer.from('free'), offset)

    await expect(download({
      fetch: vi.fn<typeof fetch>(async () => mp4Response(bytes)),
    })).rejects.toMatchObject({ code: 'DIGITAL_HUMAN_MP4_INVALID' })
  })

  it('rejects an out-of-bounds 64-bit box size', async () => {
    const bytes = new Uint8Array(REAL_MP4)
    new DataView(bytes.buffer).setUint32(0, 1)
    bytes.set(Buffer.from('ftyp'), 4)
    new DataView(bytes.buffer).setBigUint64(8, BigInt(bytes.byteLength + 1))

    await expect(download({
      fetch: vi.fn<typeof fetch>(async () => mp4Response(bytes)),
    })).rejects.toMatchObject({ code: 'DIGITAL_HUMAN_MP4_INVALID' })
  })

  it('rejects an ftyp box without a recognised ISO/MP4 brand', async () => {
    const bytes = new Uint8Array(REAL_MP4)
    bytes.fill(0, 8, 32)

    await expect(download({
      fetch: vi.fn<typeof fetch>(async () => mp4Response(bytes)),
    })).rejects.toMatchObject({ code: 'DIGITAL_HUMAN_MP4_INVALID' })
  })

  it('redacts a failed CDN response while retaining video_id', async () => {
    let thrown: unknown
    try {
      await download({
        fetch: vi.fn<typeof fetch>(async () => new Response(
          'heygen-test-secret https://username:password@example.test/private',
          { status: 503 },
        )),
      })
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(DigitalHumanMp4DownloadError)
    expect(thrown).toMatchObject({
      code: 'DIGITAL_HUMAN_MP4_UNAVAILABLE', retryable: true, videoId: 'video-123',
    })
    expect(String(thrown)).toBe(
      'DigitalHumanMp4DownloadError: DIGITAL_HUMAN_MP4_UNAVAILABLE video_id=video-123',
    )
    expect(String(thrown)).not.toContain('heygen-test-secret')
    expect(String(thrown)).not.toContain('password')
  })

  it('maps request timeout to a retryable error retaining video_id', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    }))

    await expect(download({
      fetch: fetcher,
      timeoutMs: 5,
    })).rejects.toMatchObject({
      code: 'DIGITAL_HUMAN_MP4_TIMEOUT', retryable: true, videoId: 'video-123',
    })
  })

  it.each([
    'https://127.0.0.1/video.mp4',
    'https://169.254.10.20/video.mp4',
    'https://10.0.0.8/video.mp4',
    'https://[::1]/video.mp4',
    'https://[fe80::1]/video.mp4',
    'https://[fd00::1]/video.mp4',
  ])('rejects private, link-local, or loopback destinations even when allowlisted: %s', async (videoUrl) => {
    const hostname = new URL(videoUrl).hostname.replace(/^\[|\]$/gu, '')
    const fetcher = vi.fn<typeof fetch>()

    await expect(download({ videoUrl, allowedHosts: [hostname], fetch: fetcher }))
      .rejects.toMatchObject({ code: 'DIGITAL_HUMAN_MP4_REJECTED' })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('follows reviewed redirects manually and revalidates every hop', async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.includes('files.heygen.test')) {
        return new Response(null, {
          status: 302, headers: { location: 'https://cdn.heygen.test/final.mp4' },
        })
      }
      return mp4Response(REAL_MP4)
    })

    await expect(download({ fetch: fetcher })).resolves.toEqual(REAL_MP4)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('rejects a redirect to an unreviewed or private host', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, {
      status: 302, headers: { location: 'https://127.0.0.1/private.mp4' },
    }))

    await expect(download({ fetch: fetcher, allowedHosts: ['files.heygen.test', '127.0.0.1'] }))
      .rejects.toMatchObject({ code: 'DIGITAL_HUMAN_MP4_REJECTED' })
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it('bounds redirect count', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, {
      status: 302, headers: { location: 'https://cdn.heygen.test/again.mp4' },
    }))

    await expect(download({ fetch: fetcher, maxRedirects: 1 }))
      .rejects.toMatchObject({ code: 'DIGITAL_HUMAN_MP4_REJECTED' })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('rejects declared and streamed bodies above the hard byte cap', async () => {
    await expect(download({
      maxBytes: REAL_MP4.byteLength - 1,
      fetch: vi.fn<typeof fetch>(async () => mp4Response(REAL_MP4)),
    })).rejects.toMatchObject({ code: 'DIGITAL_HUMAN_MP4_REJECTED' })

    await expect(download({
      maxBytes: REAL_MP4.byteLength - 1,
      fetch: vi.fn<typeof fetch>(async () => new Response(REAL_MP4, {
        headers: { 'content-type': 'video/mp4' },
      })),
    })).rejects.toMatchObject({ code: 'DIGITAL_HUMAN_MP4_REJECTED' })
  })

  it('rejects a non-MP4 content type before reading the body', async () => {
    await expect(download({
      fetch: vi.fn<typeof fetch>(async () => new Response(REAL_MP4, {
        headers: { 'content-type': 'text/html' },
      })),
    })).rejects.toMatchObject({ code: 'DIGITAL_HUMAN_MP4_REJECTED' })
  })
})
