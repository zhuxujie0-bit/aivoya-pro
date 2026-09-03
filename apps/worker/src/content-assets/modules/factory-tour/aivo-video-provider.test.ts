import { describe, expect, it, vi } from 'vitest'

import {
  AivoStoryboardVideoProviderError,
  createAivoStoryboardVideoProvider,
} from './aivo-video-provider.js'

const token = 'internal-test-service-token'
const workspaceId = '11111111-1111-4111-8111-111111111111'
const operationId = 'aivo-operation-1'
const signal = new AbortController().signal
const imageUrls = [
  'https://media.example.com/products/front.png?signature=one',
  'https://media.example.com/products/line.png?signature=two',
]

function mp4Bytes(): Uint8Array {
  return new Uint8Array([
    0x00, 0x00, 0x00, 0x18,
    0x66, 0x74, 0x79, 0x70,
    0x69, 0x73, 0x6f, 0x6d,
    0x00, 0x00, 0x00, 0x00,
    0x69, 0x73, 0x6f, 0x6d,
    0x6d, 0x70, 0x34, 0x32,
  ])
}

function provider(fetchImpl: typeof fetch, overrides: Record<string, unknown> = {}) {
  return createAivoStoryboardVideoProvider({
    baseUrl: 'https://aivo.example.com',
    serviceToken: token,
    inputHosts: ['media.example.com'],
    outputHosts: ['fal.media'],
    pollIntervalMs: 1,
    maxPollAttempts: 4,
    maxDownloadBytes: 1024,
    fetch: fetchImpl,
    resolveDns: vi.fn(async () => [{ address: '8.8.8.8', family: 4 as const }]),
    openPinnedDownload: vi.fn(async (url: string, init: RequestInit) => ({
      response: await fetchImpl(url, init),
      close: vi.fn(async () => undefined),
    })),
    sleep: vi.fn(async () => undefined),
    ...overrides,
  })
}

describe('Aivo storyboard video provider', () => {
  it('maps FACTORY_TOUR to the Aivo service storyboard contract with workspace auth and one stable submit', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      id: operationId,
      operation: 'storyboard',
      state: 'queued',
      statusUrl: `/api/v1/media/jobs/${operationId}`,
    }), { status: 202, headers: { 'content-type': 'application/json' } }))
    const subject = provider(fetchImpl as typeof fetch)

    const submitted = await subject.submit({
      workspaceId,
      prompt: 'Create a grounded product factory tour.',
      imageUrls,
      aspectRatio: '16:9',
      duration: 8,
      model: 'auto',
      metadata: { profileVersion: 'factory-tour-aivo-storyboard/1' },
      idempotencyKey: `aivoya-ft-${'a'.repeat(64)}`,
      signal,
    })

    expect(submitted).toEqual({ operationId })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0]!
    expect(url).toBe('https://aivo.example.com/api/v1/media/video-jobs')
    expect(init).toMatchObject({ method: 'POST' })
    const headers = new Headers(init?.headers)
    expect(headers.get('authorization')).toBe(`Bearer ${token}`)
    expect(headers.get('idempotency-key')).toBe(`aivoya-ft-${'a'.repeat(64)}`)
    expect(headers.get('x-aivo-workspace')).toBe(workspaceId)
    expect(JSON.parse(String(init?.body))).toEqual({
      operation: 'storyboard',
      request: {
        prompt: 'Create a grounded product factory tour.',
        imageUrls,
        aspectRatio: '16:9',
        duration: 8,
        model: 'auto',
        metadata: { profileVersion: 'factory-tour-aivo-storyboard/1' },
      },
    })
  })

  it.each([
    { imageUrls: [imageUrls[0]], code: 'AIVO_FACTORY_TOUR_INPUT_INVALID' },
    { imageUrls: [imageUrls[0], 'https://evil.example.net/input.png'], code: 'AIVO_FACTORY_TOUR_INPUT_HOST_NOT_ALLOWED' },
    { imageUrls: [imageUrls[0], 'http://media.example.com/input.png'], code: 'AIVO_FACTORY_TOUR_INPUT_URL_INVALID' },
  ])('fails closed before fetch for invalid storyboard image input: $code', async ({ imageUrls: invalid, code }) => {
    const fetchImpl = vi.fn()
    const subject = provider(fetchImpl as typeof fetch)

    await expect(subject.submit({
      workspaceId,
      prompt: 'Factory tour', imageUrls: invalid, aspectRatio: '16:9', duration: 8,
      model: 'auto', idempotencyKey: 'stable-key', signal,
    })).rejects.toMatchObject({ code, retryable: false })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('fails closed without live configuration and never attempts a fixture or network fallback', async () => {
    const fetchImpl = vi.fn()
    const subject = provider(fetchImpl as typeof fetch, { serviceToken: undefined, inputHosts: [] })

    await expect(subject.submit({
      workspaceId,
      prompt: 'Factory tour', imageUrls, aspectRatio: '16:9', duration: 8,
      model: 'auto', idempotencyKey: 'stable-key', signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_NOT_CONFIGURED', retryable: false })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('requires an exact trusted output host allowlist', async () => {
    const fetchImpl = vi.fn()
    const subject = provider(fetchImpl as typeof fetch, { outputHosts: [] })

    await expect(subject.download({
      outputUrl: 'https://fal.media/output/factory-tour.mp4', signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_NOT_CONFIGURED', retryable: false })
    await expect(provider(fetchImpl as typeof fetch).download({
      outputUrl: 'https://cdn.fal.media/output/factory-tour.mp4', signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_OUTPUT_HOST_NOT_ALLOWED', retryable: false })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.0.1',
    '198.18.0.1',
    '224.0.0.1',
    '240.0.0.1',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '2001:db8::1',
    'fc00::1',
    'fe80::1',
    'ff02::1',
  ])('rejects non-global DNS answer %s before opening a connection', async (address) => {
    const fetchImpl = vi.fn()
    const openPinnedDownload = vi.fn()
    const family = address.includes(':') ? 6 as const : 4 as const
    const subject = provider(fetchImpl as typeof fetch, {
      resolveDns: vi.fn(async () => [{ address, family }]),
      openPinnedDownload,
    })

    await expect(subject.download({
      outputUrl: 'https://fal.media/output/factory-tour.mp4', signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_OUTPUT_ADDRESS_NOT_ALLOWED', retryable: false })
    expect(openPinnedDownload).not.toHaveBeenCalled()
  })

  it('pins the validated DNS address into the download dispatcher and never follows redirects', async () => {
    const bytes = mp4Bytes()
    const openPinnedDownload = vi.fn(async (_url: string, init: RequestInit, pin: unknown) => ({
      response: new Response(bytes, {
        status: 200,
        headers: { 'content-type': 'video/mp4', 'content-length': String(bytes.byteLength) },
      }),
      close: vi.fn(async () => undefined),
      pin,
    }))
    const subject = provider(vi.fn() as typeof fetch, {
      resolveDns: vi.fn(async () => [{ address: '2606:4700:4700::1111', family: 6 as const }]),
      openPinnedDownload,
    })

    await subject.download({ outputUrl: 'https://fal.media/output/factory-tour.mp4', signal })

    expect(openPinnedDownload).toHaveBeenCalledWith(
      'https://fal.media/output/factory-tour.mp4',
      expect.objectContaining({ method: 'GET', redirect: 'error', signal }),
      { hostname: 'fal.media', address: '2606:4700:4700::1111', family: 6 },
    )
  })

  it('refuses to send the bearer token to a plaintext non-loopback Aivo base URL', async () => {
    const fetchImpl = vi.fn()
    const subject = provider(fetchImpl as typeof fetch, { baseUrl: 'http://aivo.example.com' })

    await expect(subject.submit({
      workspaceId,
      prompt: 'Factory tour', imageUrls, aspectRatio: '16:9', duration: 8,
      model: 'auto', idempotencyKey: 'stable-key', signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_NOT_CONFIGURED', retryable: false })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rejects an oversized operation id before it can reach durable storage', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      id: 'x'.repeat(513), operation: 'storyboard', state: 'queued',
    }), { status: 202 }))

    await expect(provider(fetchImpl as typeof fetch).submit({
      workspaceId,
      prompt: 'Factory tour', imageUrls, aspectRatio: '16:9', duration: 8,
      model: 'auto', idempotencyKey: 'stable-key', signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_SUBMIT_FAILED', retryable: false })
  })

  it('never leaks the bearer token or provider response body through a safe error', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      code: 'AIVO_SERVICE_AUTH_INVALID',
      error: `rejected ${token}`,
    }), { status: 401, headers: { 'content-type': 'application/json' } }))

    const error = await provider(fetchImpl as typeof fetch).submit({
      workspaceId,
      prompt: 'Factory tour', imageUrls, aspectRatio: '16:9', duration: 8,
      model: 'auto', idempotencyKey: 'stable-key', signal,
    }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AivoStoryboardVideoProviderError)
    expect(error).toMatchObject({ code: 'AIVO_FACTORY_TOUR_AUTH_INVALID', retryable: false })
    expect(String(error)).not.toContain(token)
    expect((error as Error).message).not.toContain('rejected')
  })

  it('maps the service idempotency conflict without retrying', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      code: 'IDEMPOTENCY_CONFLICT',
    }), { status: 409, headers: { 'content-type': 'application/json' } }))

    await expect(provider(fetchImpl as typeof fetch).submit({
      workspaceId,
      prompt: 'Factory tour', imageUrls, aspectRatio: '16:9', duration: 8,
      model: 'auto', idempotencyKey: 'stable-key', signal,
    })).rejects.toMatchObject({
      code: 'AIVO_FACTORY_TOUR_IDEMPOTENCY_CONFLICT',
      retryable: false,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('polls queued/running to a normalized succeeded result', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: operationId, operation: 'storyboard', state: 'queued' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: operationId, operation: 'storyboard', state: 'running' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: operationId,
        operation: 'storyboard',
        state: 'succeeded',
        result: {
          outputUrls: ['https://fal.media/output/factory-tour.mp4'],
          mimeType: 'video/mp4',
          model: 'fal-ai/kling-video/v2.1/master/image-to-video',
          generationParameters: { operation: 'storyboard', aspectRatio: '16:9', duration: 8 },
        },
      }), { status: 200 }))

    await expect(provider(fetchImpl as typeof fetch).poll({ workspaceId, operationId, signal })).resolves.toEqual({
      outputUrl: 'https://fal.media/output/factory-tour.mp4',
      mimeType: 'video/mp4',
      modelId: 'fal-ai/kling-video/v2.1/master/image-to-video',
      generationParameters: { aspectRatio: '16:9', duration: 8 },
    })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(fetchImpl.mock.calls.every(([url]) => url === `https://aivo.example.com/api/v1/media/jobs/${operationId}`)).toBe(true)
    expect(fetchImpl.mock.calls.every(([, init]) => new Headers(init?.headers).get('x-aivo-workspace') === workspaceId)).toBe(true)
  })

  it('retries transient polling failures without resubmitting and preserves the operation id', async () => {
    const fetchImpl = vi.fn()
      .mockRejectedValueOnce(new TypeError('network down'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: operationId, operation: 'storyboard', state: 'running' }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: operationId,
        operation: 'storyboard',
        state: 'succeeded',
        result: {
          outputUrls: ['https://fal.media/output/factory-tour.mp4'], mimeType: 'video/mp4', model: 'model-1',
          generationParameters: { operation: 'storyboard', aspectRatio: '16:9', duration: 8 },
        },
      }), { status: 200 }))

    await expect(provider(fetchImpl as typeof fetch).poll({ workspaceId, operationId, signal })).resolves.toMatchObject({ modelId: 'model-1' })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(fetchImpl.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true)
  })

  it.each(['failed', 'cancelled'] as const)('treats Aivo %s as terminal and non-retryable', async (state) => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      id: operationId, operation: 'storyboard', state, error: { code: 'PROVIDER_TASK_FAILED', message: token },
    }), { status: 200 }))

    await expect(provider(fetchImpl as typeof fetch).poll({ workspaceId, operationId, signal }))
      .rejects.toMatchObject({ code: `AIVO_FACTORY_TOUR_${state.toUpperCase()}`, retryable: false })
  })

  it('honors abort while polling and performs no further request', async () => {
    const controller = new AbortController()
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      id: operationId, operation: 'storyboard', state: 'running',
    }), { status: 200 }))
    const subject = provider(fetchImpl as typeof fetch, {
      sleep: vi.fn(async () => controller.abort(new Error('worker shutdown'))),
    })

    await expect(subject.poll({ workspaceId, operationId, signal: controller.signal })).rejects.toMatchObject({
      code: 'AIVO_FACTORY_TOUR_ABORTED', retryable: true,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('rejects an invalid workspace before submit or poll can call Aivo', async () => {
    const fetchImpl = vi.fn()
    const subject = provider(fetchImpl as typeof fetch)

    await expect(subject.submit({
      workspaceId: 'invalid workspace',
      prompt: 'Factory tour', imageUrls, aspectRatio: '16:9', duration: 8,
      model: 'auto', idempotencyKey: 'stable-key', signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_INPUT_INVALID', retryable: false })
    await expect(subject.poll({
      workspaceId: 'invalid workspace', operationId, signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_POLL_FAILED', retryable: false })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('downloads only a bounded, structurally valid MP4 from a public HTTPS output URL', async () => {
    const bytes = mp4Bytes()
    const fetchImpl = vi.fn(async () => new Response(bytes, {
      status: 200,
      headers: { 'content-type': 'video/mp4', 'content-length': String(bytes.byteLength) },
    }))

    await expect(provider(fetchImpl as typeof fetch).download({
      outputUrl: 'https://fal.media/output/factory-tour.mp4', signal,
    })).resolves.toEqual({ bytes, mimeType: 'video/mp4' })
  })

  it.each([
    { url: 'http://fal.media/output.mp4', bytes: mp4Bytes(), type: 'video/mp4' },
    { url: 'https://127.0.0.1/output.mp4', bytes: mp4Bytes(), type: 'video/mp4' },
    { url: 'https://fal.media/output.mp4', bytes: mp4Bytes(), type: 'text/html' },
  ])('rejects unsafe or invalid output without returning bytes: $url / $type', async ({ url, bytes, type }) => {
    const fetchImpl = vi.fn(async () => new Response(bytes, {
      status: 200,
      headers: { 'content-type': type, 'content-length': String(bytes.byteLength) },
    }))

    await expect(provider(fetchImpl as typeof fetch).download({ outputUrl: url, signal }))
      .rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_OUTPUT_INVALID', retryable: false })
  })

  it('cancels a streamed download as soon as it crosses the byte ceiling', async () => {
    const cancel = vi.fn()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(mp4Bytes())
        controller.enqueue(new Uint8Array([1]))
      },
      cancel,
    })
    const fetchImpl = vi.fn(async () => new Response(stream, {
      status: 200,
      headers: { 'content-type': 'video/mp4' },
    }))

    await expect(provider(fetchImpl as typeof fetch, { maxDownloadBytes: mp4Bytes().byteLength }).download({
      outputUrl: 'https://fal.media/output/factory-tour.mp4', signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_OUTPUT_INVALID', retryable: false })
    expect(cancel).toHaveBeenCalledTimes(1)
  })
})
