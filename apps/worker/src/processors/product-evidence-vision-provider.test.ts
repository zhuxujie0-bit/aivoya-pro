import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createProductEvidenceVisionProvider,
  PRODUCT_EVIDENCE_VISION_PROVIDER_FAILED,
  PRODUCT_EVIDENCE_VISION_PROVIDER_KEY_MISSING,
} from './product-evidence-vision-provider.js'

const ENV_KEYS = ['DASHSCOPE_API_KEY', 'OPENAI_API_KEY', 'OPENAI_BASE_URL'] as const
let savedEnv: Record<string, string | undefined>

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
  for (const key of ENV_KEYS) delete process.env[key]
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
})

function imageInput() {
  return {
    sourceLocator: { type: 'PAGE' as const, pageNumber: 3 },
    images: [{ mimeType: 'image/png', bytes: Uint8Array.of(1, 2, 3) }],
  }
}

function chatResponse(body: unknown): Response {
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify(body) } }],
  }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

const analysis = {
  ocrText: '产品铭牌',
  visualObservations: ['金属外壳'],
  layoutRelations: ['铭牌位于外壳右侧'],
  visualAnchors: ['右侧铭牌'],
  unknowns: ['无法确认内部结构'],
}

describe('createProductEvidenceVisionProvider', () => {
  it('uses Qwen successfully without calling the Luna fallback', async () => {
    process.env.DASHSCOPE_API_KEY = 'qwen-test-key'
    process.env.OPENAI_API_KEY = 'luna-test-key'
    const fetchMock = vi.fn(async () => chatResponse(analysis))

    const result = await createProductEvidenceVisionProvider({ fetch: fetchMock }).read(imageInput())

    expect(result).toMatchObject({
      ...analysis,
      provider: 'dashscope',
      model: 'qwen3.7-flash',
      durationMs: expect.any(Number),
    })
    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions')
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer qwen-test-key' })
    expect(JSON.parse(String(init?.body)).model).toBe('qwen3.7-flash')
    expect(JSON.stringify(result)).not.toContain('confidence')
  })

  it('calls Luna when the Qwen request fails and returns the Luna result metadata', async () => {
    process.env.DASHSCOPE_API_KEY = 'qwen-test-key'
    process.env.OPENAI_API_KEY = 'luna-test-key'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('upstream unavailable', { status: 503 }))
      .mockResolvedValueOnce(new Response('upstream unavailable', { status: 503 }))
      .mockResolvedValueOnce(chatResponse(analysis))

    const result = await createProductEvidenceVisionProvider({ fetch: fetchMock }).read(imageInput())

    expect(result).toMatchObject({ provider: 'openai', model: 'gpt-5.6-luna', ...analysis })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[2]?.[0]).toBe('https://api.openai.com/v1/chat/completions')
    expect(fetchMock.mock.calls[2]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer luna-test-key' })
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)).model).toBe('gpt-5.6-luna')
  })

  it('retries Qwen once before using the Luna fallback', async () => {
    process.env.DASHSCOPE_API_KEY = 'qwen-test-key'
    process.env.OPENAI_API_KEY = 'luna-test-key'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(chatResponse({}))
      .mockResolvedValueOnce(chatResponse(analysis))

    const result = await createProductEvidenceVisionProvider({ fetch: fetchMock }).read(imageInput())

    expect(result).toMatchObject({ provider: 'dashscope', model: 'qwen3.7-flash', ...analysis })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('uses Luna when the DashScope key is unavailable', async () => {
    process.env.OPENAI_API_KEY = 'luna-test-key'
    const fetchMock = vi.fn(async () => chatResponse(analysis))

    const result = await createProductEvidenceVisionProvider({ fetch: fetchMock }).read(imageInput())

    expect(result).toMatchObject({ provider: 'openai', model: 'gpt-5.6-luna', ...analysis })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/chat/completions')
  })

  it('throws a stable error when both providers fail', async () => {
    process.env.DASHSCOPE_API_KEY = 'qwen-test-key'
    process.env.OPENAI_API_KEY = 'luna-test-key'
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockRejectedValueOnce(new Error('network still down'))
      .mockResolvedValueOnce(new Response('still unavailable', { status: 500 }))
      .mockResolvedValueOnce(new Response('still unavailable', { status: 500 }))

    await expect(createProductEvidenceVisionProvider({ fetch: fetchMock }).read(imageInput()))
      .rejects.toMatchObject({ code: PRODUCT_EVIDENCE_VISION_PROVIDER_FAILED, message: PRODUCT_EVIDENCE_VISION_PROVIDER_FAILED })
    // Two attempts per provider: both paths retry once before giving up.
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('recovers on the fallback retry when the first fallback attempt drops the connection', async () => {
    process.env.DASHSCOPE_API_KEY = ''
    process.env.OPENAI_API_KEY = 'luna-test-key'
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce(chatResponse(analysis))

    const reading = await createProductEvidenceVisionProvider({ fetch: fetchMock }).read(imageInput())

    expect(reading).toMatchObject({ ...analysis, provider: 'openai', model: 'gpt-5.6-luna' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('falls back when Qwen returns an output shape containing the forbidden confidence field', async () => {
    process.env.DASHSCOPE_API_KEY = 'qwen-test-key'
    process.env.OPENAI_API_KEY = 'luna-test-key'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(chatResponse({ ...analysis, confidence: 0.9 }))
      .mockResolvedValueOnce(chatResponse({ ...analysis, confidence: 0.9 }))
      .mockResolvedValueOnce(chatResponse(analysis))

    const result = await createProductEvidenceVisionProvider({ fetch: fetchMock }).read(imageInput())

    expect(result.provider).toBe('openai')
    expect(result.model).toBe('gpt-5.6-luna')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('fails without keys and does not call the injected transport', async () => {
    const fetchMock = vi.fn()

    await expect(createProductEvidenceVisionProvider({ fetch: fetchMock }).read(imageInput()))
      .rejects.toMatchObject({ code: PRODUCT_EVIDENCE_VISION_PROVIDER_KEY_MISSING, message: PRODUCT_EVIDENCE_VISION_PROVIDER_KEY_MISSING })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
