import { describe, expect, it, vi } from 'vitest'

import {
  HeyGenV3Client,
  HeyGenV3ProviderError,
} from './heygen-v3.js'

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.toString()
  return input.url
}

describe('HeyGenV3Client', () => {
  it('maps text and configured voice to POST /v3/voices/speech with server-side auth', async () => {
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      expect(requestUrl(input)).toBe('https://api.heygen.test/v3/voices/speech')
      expect(init?.method).toBe('POST')
      const headers = new Headers(init?.headers)
      expect(headers.get('x-api-key')).toBe('heygen-test-secret')
      expect(headers.get('content-type')).toBe('application/json')
      expect(JSON.parse(String(init?.body))).toEqual({
        text: 'Grounded product script.',
        voice_id: 'voice-01',
        speed: 1,
      })
      return jsonResponse({ data: { audio_url: 'https://files.heygen.test/audio.mp3', duration: 8.25 } })
    })
    const client = new HeyGenV3Client({
      baseUrl: 'https://api.heygen.test', apiKey: 'heygen-test-secret', fetch: fetcher,
      requestTimeoutMs: 1_000,
    })

    await expect(client.synthesizeSpeech({
      text: 'Grounded product script.',
      voiceId: 'voice-01',
      signal: new AbortController().signal,
    })).resolves.toEqual({ audioUrl: 'https://files.heygen.test/audio.mp3', durationMs: 8_250 })
  })

  it('maps public image and generated audio to one POST /v3/videos render', async () => {
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      expect(requestUrl(input)).toBe('https://api.heygen.test/v3/videos')
      expect(init?.method).toBe('POST')
      expect(JSON.parse(String(init?.body))).toEqual({
        type: 'image',
        image: { type: 'url', url: 'https://assets.example/avatar.png' },
        audio_url: 'https://files.heygen.test/audio.mp3',
        aspect_ratio: '16:9',
        resolution: '720p',
      })
      return jsonResponse({ data: { video_id: 'video-123' } }, 202)
    })
    const client = new HeyGenV3Client({
      baseUrl: 'https://api.heygen.test', apiKey: 'heygen-test-secret', fetch: fetcher,
      requestTimeoutMs: 1_000,
    })

    await expect(client.submitVideo({
      imageUrl: 'https://assets.example/avatar.png',
      audioUrl: 'https://files.heygen.test/audio.mp3',
      signal: new AbortController().signal,
    })).resolves.toEqual({ videoId: 'video-123' })
  })

  it.each([
    [{ status: 'processing' }, { status: 'in_progress' }],
    [{ status: 'completed', video_url: 'https://files.heygen.test/video.mp4' },
      { status: 'completed', videoUrl: 'https://files.heygen.test/video.mp4' }],
    [{ status: 'failed', failure_message: 'secret provider detail' }, { status: 'failed' }],
  ] as const)('maps GET /v3/videos/:id status without exposing provider detail', async (data, expected) => {
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      expect(requestUrl(input)).toBe('https://api.heygen.test/v3/videos/video-123')
      expect(init?.method).toBe('GET')
      return jsonResponse({ data })
    })
    const client = new HeyGenV3Client({
      baseUrl: 'https://api.heygen.test', apiKey: 'heygen-test-secret', fetch: fetcher,
      requestTimeoutMs: 1_000,
    })

    await expect(client.getVideoStatus('video-123', new AbortController().signal))
      .resolves.toEqual(expected)
  })

  it('redacts credentials and response bodies from HTTP telemetry while preserving status metadata', async () => {
    const sensitiveKey = 'sk-test-SHOULD-NOT-LEAK'
    const sensitiveBody = `${sensitiveKey} 假正文 https://username:password@example.test/private?token=secret`
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const fetcher = vi.fn<typeof fetch>(async () => jsonResponse({
      message: sensitiveBody,
    }, 503))
    const client = new HeyGenV3Client({
      baseUrl: 'https://api.heygen.test', apiKey: sensitiveKey, fetch: fetcher,
      requestTimeoutMs: 1_000,
    })

    let thrown: unknown
    try {
      await client.getVideoStatus('video-123', new AbortController().signal)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(HeyGenV3ProviderError)
    expect(thrown).toMatchObject({
      code: 'HEYGEN_UNAVAILABLE', stage: 'video_status', retryable: true, videoId: 'video-123',
    })
    expect(String(thrown)).toBe('HeyGenV3ProviderError: HEYGEN_UNAVAILABLE video_id=video-123')
    const logged = stdout.mock.calls.map(([chunk]) => String(chunk)).join('')
    expect(logged).toContain('"stage":"video_status"')
    expect(logged).toContain('"status":503')
    expect(logged).toContain('"reason":"HEYGEN_UNAVAILABLE"')
    expect(logged).not.toContain(sensitiveKey)
    expect(logged).not.toContain('假正文')
    expect(String(thrown)).not.toContain('password')
    expect(logged).not.toContain('password')
    expect(logged).not.toContain('?token=secret')
    stdout.mockRestore()
  })

  it('maps unknown transport errors to a stage code without logging Error.message', async () => {
    const sensitiveKey = 'sk-test-SHOULD-NOT-LEAK'
    const sensitiveMessage = `${sensitiveKey} 假正文 prompt https://user:pass@example.test/path?key=secret`
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const client = new HeyGenV3Client({
      baseUrl: 'https://api.heygen.test',
      apiKey: sensitiveKey,
      fetch: vi.fn<typeof fetch>(async () => { throw new Error(sensitiveMessage) }),
      requestTimeoutMs: 1_000,
    })

    await expect(client.synthesizeSpeech({
      text: 'Private prompt body.',
      voiceId: 'voice-01',
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'HEYGEN_UNAVAILABLE', stage: 'speech', retryable: true })

    const logged = stdout.mock.calls.map(([chunk]) => String(chunk)).join('')
    expect(logged).toContain('"reason":"UNKNOWN_SPEECH"')
    expect(logged).not.toContain(sensitiveKey)
    expect(logged).not.toContain('假正文')
    expect(logged).not.toContain('user:pass')
    expect(logged).not.toContain('?key=secret')
    stdout.mockRestore()
  })

  it('marks an invalid 2xx provider video_id as submission-unknown without logging it', async () => {
    const client = new HeyGenV3Client({
      baseUrl: 'https://api.heygen.test',
      apiKey: 'heygen-test-secret',
      fetch: vi.fn<typeof fetch>(async () => jsonResponse({
        data: { video_id: 'video-123\nheygen-test-secret' },
      }, 202)),
      requestTimeoutMs: 1_000,
    })

    let thrown: unknown
    try {
      await client.submitVideo({
        imageUrl: 'https://assets.example/avatar.png',
        audioUrl: 'https://files.heygen.test/audio.mp3',
        signal: new AbortController().signal,
      })
    } catch (error) {
      thrown = error
    }
    expect(thrown).toMatchObject({
      code: 'HEYGEN_SUBMISSION_UNKNOWN', stage: 'video_submit', retryable: false,
    })
    expect(String(thrown)).not.toContain('heygen-test-secret')
  })

  it.each([
    new Response('{not-json', { status: 202, headers: { 'content-type': 'application/json' } }),
    jsonResponse({ data: {} }, 202),
  ])('marks malformed or missing-id 2xx submit responses as submission-unknown', async (response) => {
    const client = new HeyGenV3Client({
      baseUrl: 'https://api.heygen.test', apiKey: 'heygen-test-secret',
      fetch: vi.fn<typeof fetch>(async () => response.clone()), requestTimeoutMs: 1_000,
    })

    await expect(client.submitVideo({
      imageUrl: 'https://assets.example/avatar.png',
      audioUrl: 'https://files.heygen.test/audio.mp3',
      signal: new AbortController().signal,
    })).rejects.toMatchObject({
      code: 'HEYGEN_SUBMISSION_UNKNOWN', stage: 'video_submit', retryable: false,
    })
  })

  it('keeps invalid pre-send URLs as a normal invalid request and never calls fetch', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const client = new HeyGenV3Client({
      baseUrl: 'https://api.heygen.test', apiKey: 'heygen-test-secret', fetch: fetcher,
      requestTimeoutMs: 1_000,
    })

    await expect(client.submitVideo({
      imageUrl: 'http://127.0.0.1/avatar.png',
      audioUrl: 'https://files.heygen.test/audio.mp3',
      signal: new AbortController().signal,
    })).rejects.toMatchObject({
      code: 'HEYGEN_INVALID_RESPONSE', stage: 'video_submit', retryable: false,
    })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('maps an internal request timeout to a retryable error with video_id', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    }))
    const client = new HeyGenV3Client({
      baseUrl: 'https://api.heygen.test', apiKey: 'heygen-test-secret', fetch: fetcher,
      requestTimeoutMs: 5,
    })

    await expect(client.getVideoStatus('video-123', new AbortController().signal))
      .rejects.toMatchObject({
        code: 'HEYGEN_TIMEOUT', stage: 'video_status', retryable: true, videoId: 'video-123',
      })
  })

  it('marks a video-submit timeout as submission-unknown instead of retryable', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    }))
    const client = new HeyGenV3Client({
      baseUrl: 'https://api.heygen.test', apiKey: 'heygen-test-secret', fetch: fetcher,
      requestTimeoutMs: 5,
    })

    await expect(client.submitVideo({
      imageUrl: 'https://assets.example/avatar.png',
      audioUrl: 'https://files.heygen.test/audio.mp3',
      signal: new AbortController().signal,
    })).rejects.toMatchObject({
      code: 'HEYGEN_SUBMISSION_UNKNOWN', stage: 'video_submit', retryable: false,
      videoId: undefined,
    })
  })
})
