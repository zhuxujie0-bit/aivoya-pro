import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PaidProviderTerminalPersistError } from '../orchestration/paid-provider-stage.js'
import type {
  ContentAssetImageGenerationRequest,
  ContentAssetVisionRequest,
} from '../orchestration/types.js'
import {
  createContentAssetImageGenerationPort,
  createContentAssetRegionalCopyPort,
  createContentAssetVisionProvider,
} from './providers.js'

// isPng() (the internal PNG-signature check every port relies on) only inspects the 8-byte PNG
// signature, so a fixture only needs the signature plus a distinguishing marker byte to be treated
// as a valid-but-fake PNG throughout the ports under test.
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const SENSITIVE_KEY = 'sk-test-SHOULD-NOT-LEAK'
const SENSITIVE_BODY = `${SENSITIVE_KEY} 假正文 https://user:password@example.test/private?token=secret`
function fakePng(marker: number): Uint8Array {
  return Uint8Array.from([...PNG_SIGNATURE, marker, marker, marker])
}
function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

const OPENAI_ENV_KEYS = [
  'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_MODEL',
  'OPENAI_IMAGE_API_KEY', 'OPENAI_IMAGE_BASE_URL', 'OPENAI_IMAGE_MODEL',
  // 代理变量必须一起清掉，否则 providers.ts 的出网走 undici ProxyAgent 而不是
  // globalThis.fetch，下面每个 live-mode 用例的 vi.stubGlobal('fetch') 就会被绕过，
  // 测试会带着假 key 真的请求 api.openai.com（401 → 红）。开发机上普遍配了 HTTPS_PROXY，
  // CI 上没有——这正是这批用例过去只在本机红的原因。
  'OPENAI_IMAGE_PROXY_URL', 'HTTPS_PROXY', 'https_proxy',
] as const

let savedEnv: Record<string, string | undefined>

beforeEach(() => {
  savedEnv = Object.fromEntries(OPENAI_ENV_KEYS.map((key) => [key, process.env[key]]))
  for (const key of OPENAI_ENV_KEYS) delete process.env[key]
})

afterEach(() => {
  for (const key of OPENAI_ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
  vi.unstubAllGlobals()
})

function abortSignal(): AbortSignal {
  return new AbortController().signal
}

function chatResponse(body: Record<string, unknown>): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(body) } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function visionRequest(sourceCount = 1): ContentAssetVisionRequest {
  return {
    sources: Array.from({ length: sourceCount }, (_, index) => ({
      sourceId: `src-${index + 1}`,
      mimeType: 'image/png',
      sha256: (index + 1).toString(16).repeat(64),
      sizeBytes: 1024,
      width: 800,
      height: 600,
      privacyFlags: [],
    })),
    imageBytes: Array.from({ length: sourceCount }, (_, index) => ({
      artifactId: `artifact-${index + 1}`,
      mimeType: 'image/png',
      sha256: (index + 1).toString(16).repeat(64),
      bytes: Uint8Array.of(index + 1),
    })),
  }
}

function imageRequest(referenceBytes: Uint8Array, referenceCount = 1): ContentAssetImageGenerationRequest {
  return {
    inputMode: 'VISUAL_REFERENCE',
    sourceProfileFingerprint: 'b'.repeat(64),
    prompt: 'a studio product photo',
    promptProfileVersion: 'visual-reference-image/2',
    references: Array.from({ length: referenceCount }, (_, index) => ({
      artifactId: `artifact-ref-${index + 1}`,
      mimeType: 'image/png',
      sha256: (index + 1).toString(16).repeat(64),
      bytes: referenceBytes,
    })),
  }
}

function textImageRequest(): ContentAssetImageGenerationRequest {
  return {
    inputMode: 'TEXT_GROUNDED',
    sourceProfileFingerprint: 'b'.repeat(64),
    prompt: 'a conceptual product visual grounded in frozen product facts',
    promptProfileVersion: 'text-grounded-image/1',
    references: [],
  }
}

const identityEvidenceId = `visual:${'a'.repeat(64)}`

function copyInput(locale: 'zh-CN' | 'en-US') {
  return {
    schemaVersion: 'content-asset-regional-copy-input/1' as const,
    locale,
    profileReviewStatus: 'PENDING_REVIEW' as const,
    sourceProfileFingerprint: 'd'.repeat(64),
    regionProfileVersion: 'region-profile/1',
    promptProfileVersion: 'regional-copy-prompt/1',
    modelProfileVersion: 'regional-copy-model/1',
    productProfile: {
      schemaVersion: 'content-asset-product-profile/1' as const,
      productName: {
        state: 'OBSERVED' as const,
        value: 'ANKER PRIME A2345',
        evidenceBlockIds: [identityEvidenceId],
        confidence: 0.98,
      },
      category: { state: 'UNKNOWN' as const, reason: 'No category label is readable' },
      visibleFeatures: [],
      sensitiveFindings: [],
    },
    evidenceRefs: [
      { evidenceBlockId: identityEvidenceId, category: 'PRODUCT_IDENTITY' as const, publicUse: 'ALLOW' as const },
    ],
    immutableFacts: [],
  }
}

// Same as copyInput(), but with one observed visible feature — the shape the vision provider's
// observed() helper actually produces (see runtime/providers.ts): non-empty evidenceBlockIds
// referencing the same public, ALLOW-listed evidence block already used for productName.
function copyInputWithFeature(locale: 'zh-CN' | 'en-US') {
  const base = copyInput(locale)
  return {
    ...base,
    productProfile: {
      ...base.productProfile,
      visibleFeatures: [{
        state: 'OBSERVED' as const,
        value: 'USB-C port visible on the side panel',
        evidenceBlockIds: [identityEvidenceId],
        confidence: 0.9,
      }],
    },
  }
}

describe('createContentAssetVisionProvider', () => {
  it('offline (no key): honest local-placeholder identity, deterministic output, never touches the network', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const provider = createContentAssetVisionProvider()
    expect(provider.identity.providerId).toBe('local-placeholder-vision')
    expect(provider.identity.modelId).not.toBe('gpt-4o')
    expect(provider.identity.modelVersion).toBe('offline')

    const result = await provider.submit({
      request: visionRequest(), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })
    expect(result.status).toBe('SUCCEEDED')
    if (result.status !== 'SUCCEEDED') throw new Error('unreachable')
    const review = await provider.persist({ output: result.output, signal: abortSignal() })
    expect(review.productProfile.productName.state).toBe('OBSERVED')
    if (review.productProfile.productName.state !== 'OBSERVED') throw new Error('unreachable')
    expect(review.productProfile.productName.value).toMatch(/offline/iu)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('offline (no key) with requireProvider: refuses to run instead of producing placeholder output', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const provider = createContentAssetVisionProvider({ requireProvider: true })
    expect(provider.identity.providerId).toBe('local-placeholder-vision')

    await expect(provider.submit({
      request: visionRequest(), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })).rejects.toMatchObject({ message: 'CONTENT_ASSET_VISION_PROVIDER_REQUIRED' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('live mode (key configured) ignores requireProvider — a configured provider is never blocked', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn(async () => chatResponse({
      productName: 'Widget Z', category: 'Gadgets', features: [],
    })))

    const provider = createContentAssetVisionProvider({ requireProvider: true })
    const result = await provider.submit({
      request: visionRequest(), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })
    expect(result.status).toBe('SUCCEEDED')
  })

  it('live mode sends every image when more than eight sources are supplied', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    const fetchMock = vi.fn(async () =>
      chatResponse({ productName: 'Widget Z', category: 'Gadgets', features: [] }))
    vi.stubGlobal('fetch', fetchMock)

    const provider = createContentAssetVisionProvider()
    expect(provider.identity.profileVersion).toBe('vision/2')
    await provider.submit({
      request: visionRequest(9), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })

    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as {
      messages: Array<{ content: Array<{ type: string }> }>
    }
    expect(body.messages[1]!.content.filter(({ type }) => type === 'image_url')).toHaveLength(9)
  })

  it('live mode (key configured) fails the job when the call fails, without substituting filler', async () => {
    process.env.OPENAI_API_KEY = SENSITIVE_KEY
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const fetchMock = vi.fn(async () => new Response(SENSITIVE_BODY, { status: 500 }))
    vi.stubGlobal('fetch', fetchMock)

    const provider = createContentAssetVisionProvider()
    expect(provider.identity.providerId).toBe('openai-vision')

    await expect(provider.submit({
      request: visionRequest(), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })).rejects.toMatchObject({ message: 'CONTENT_ASSET_VISION_CALL_FAILED' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const logged = consoleError.mock.calls.flat().map(String).join(' ')
    expect(logged).toContain('"stage":"CHAT_HTTP"')
    expect(logged).toContain('"status":500')
    expect(logged).not.toContain(SENSITIVE_KEY)
    expect(logged).not.toContain('假正文')
    expect(logged).not.toContain('password')
    expect(logged).not.toContain('?token=secret')
    consoleError.mockRestore()
  })

  it('does not log transport Error.message, credentials, prompt text, or URL details', async () => {
    process.env.OPENAI_API_KEY = SENSITIVE_KEY
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error(SENSITIVE_BODY) }))

    const provider = createContentAssetVisionProvider()
    await expect(provider.submit({
      request: visionRequest(), requestKeyHash: 'k'.repeat(10),
      idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })).rejects.toMatchObject({ message: 'CONTENT_ASSET_VISION_CALL_FAILED' })

    const logged = consoleError.mock.calls.flat().map(String).join(' ')
    expect(logged).toContain('"reason":"UNKNOWN_CHAT_TRANSPORT"')
    expect(logged).not.toContain(SENSITIVE_KEY)
    expect(logged).not.toContain('假正文')
    expect(logged).not.toContain('password')
    expect(logged).not.toContain('?token=secret')
    consoleError.mockRestore()
  })

  it('live mode succeeds with a real response (regression smoke test)', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn(async () => chatResponse({
      productName: 'Widget X', category: 'Gadgets', features: ['Feature A', 'Feature B'],
    })))

    const provider = createContentAssetVisionProvider()
    const result = await provider.submit({
      request: visionRequest(), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })
    expect(result.status).toBe('SUCCEEDED')
    if (result.status !== 'SUCCEEDED') throw new Error('unreachable')
    const review = await provider.persist({ output: result.output, signal: abortSignal() })
    if (review.productProfile.productName.state !== 'OBSERVED') throw new Error('unreachable')
    expect(review.productProfile.productName.value).toBe('Widget X')
  })
})

describe('createContentAssetImageGenerationPort', () => {
  it('offline mode accepts more than eight references without truncation', async () => {
    const port = createContentAssetImageGenerationPort()

    await expect(port.submit({
      request: imageRequest(fakePng(0xaa), 9),
      requestKeyHash: 'k'.repeat(10),
      idempotencyKey: 'k'.repeat(10),
      signal: abortSignal(),
    })).resolves.toMatchObject({ status: 'SUCCEEDED' })
  })

  it('offline (no key): honest local-placeholder identity, deterministic placeholder bytes, never the reference image', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const reference = fakePng(0xaa)

    const port = createContentAssetImageGenerationPort()
    expect(port.identity.providerId).toBe('local-placeholder-image')
    expect(port.identity.providerId).not.toBe('aivo-internal')
    expect(port.identity.modelId).not.toBe('gpt-image-2')

    const submitted = await port.submit({
      request: imageRequest(reference), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })
    expect(submitted.status).toBe('SUCCEEDED')
    if (submitted.status !== 'SUCCEEDED') throw new Error('unreachable')
    const persisted = await port.persist({ output: submitted.output, signal: abortSignal() })
    expect(persisted.mimeType).toBe('image/png')
    expect(persisted.bytes).not.toEqual(reference)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('offline (no key) with requireProvider: refuses to run instead of producing placeholder bytes', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const reference = fakePng(0xcc)

    const port = createContentAssetImageGenerationPort({ requireProvider: true })
    expect(port.identity.providerId).toBe('local-placeholder-image')

    await expect(port.submit({
      request: imageRequest(reference), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })).rejects.toMatchObject({ message: 'CONTENT_ASSET_IMAGE_PROVIDER_REQUIRED' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('live mode (key configured) ignores requireProvider — a configured provider is never blocked', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    const generated = fakePng(0x33)
    const reference = fakePng(0x44)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: [{ b64_json: toBase64(generated) }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })))

    const port = createContentAssetImageGenerationPort({ requireProvider: true })
    const submitted = await port.submit({
      request: imageRequest(reference), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })
    expect(submitted.status).toBe('SUCCEEDED')
  })

  it('live mode (key configured) fails the job when the call fails — no reference-image or blank fallback', async () => {
    process.env.OPENAI_API_KEY = SENSITIVE_KEY
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const fetchMock = vi.fn(async () => new Response(SENSITIVE_BODY, { status: 500 }))
    vi.stubGlobal('fetch', fetchMock)
    const reference = fakePng(0xbb)

    const port = createContentAssetImageGenerationPort()
    expect(port.identity.providerId).toBe('aivo-internal')

    const rejection = port.submit({
      request: imageRequest(reference), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })
    await expect(rejection).rejects.toBeInstanceOf(PaidProviderTerminalPersistError)
    await expect(rejection).rejects.toMatchObject({ code: 'CONTENT_ASSET_IMAGE_GENERATION_CALL_FAILED' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const logged = consoleError.mock.calls.flat().map(String).join(' ')
    expect(logged).toContain('"stage":"IMAGE_HTTP"')
    expect(logged).toContain('"status":500')
    expect(logged).not.toContain(SENSITIVE_KEY)
    expect(logged).not.toContain('假正文')
    expect(logged).not.toContain('password')
    expect(logged).not.toContain('?token=secret')
    consoleError.mockRestore()
  })

  it('live mode succeeds with generated bytes, distinct from the reference image (regression smoke test)', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    const generated = fakePng(0x11)
    const reference = fakePng(0x22)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: [{ b64_json: toBase64(generated) }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })))

    const port = createContentAssetImageGenerationPort()
    const submitted = await port.submit({
      request: imageRequest(reference), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })
    expect(submitted.status).toBe('SUCCEEDED')
    if (submitted.status !== 'SUCCEEDED') throw new Error('unreachable')
    const persisted = await port.persist({ output: submitted.output, signal: abortSignal() })
    expect(persisted.bytes).toEqual(generated)
    expect(persisted.bytes).not.toEqual(reference)
  })

  it('live default model binds the OpenAI FormData model to the recorded provider identity', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    delete process.env.OPENAI_IMAGE_MODEL
    const generated = fakePng(0x55)
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      data: [{ b64_json: toBase64(generated) }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    const port = createContentAssetImageGenerationPort()
    const submitted = await port.submit({
      request: imageRequest(fakePng(0x66)), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })
    expect(submitted.status).toBe('SUCCEEDED')

    const form = fetchMock.mock.calls[0]?.[1]?.body
    expect(form).toBeInstanceOf(FormData)
    expect((form as FormData).get('model')).toBe('gpt-image-2')
    expect(port.identity.modelId).toBe('gpt-image-2')
    expect((form as FormData).get('model')).toBe(port.identity.modelId)
  })

  it('uses text-to-image generations with no reference field for TEXT_GROUNDED', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    const generated = fakePng(0x77)
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      data: [{ b64_json: toBase64(generated) }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    const port = createContentAssetImageGenerationPort()
    const submitted = await port.submit({
      request: textImageRequest(), requestKeyHash: 'k'.repeat(10),
      idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })

    expect(submitted.status).toBe('SUCCEEDED')
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/images/generations')
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<string, unknown>
    expect(body).toMatchObject({ model: 'gpt-image-2', prompt: textImageRequest().prompt, n: 1 })
    expect(body).not.toHaveProperty('references')
    expect(port.identity.profileVersion).toBe('r11/1')
  })

  it('rejects an explicitly configured image model other than gpt-image-2 before creating a port', () => {
    process.env.OPENAI_IMAGE_MODEL = 'gpt-image-1'

    expect(() => createContentAssetImageGenerationPort()).toThrow('OPENAI_IMAGE_MODEL_UNSUPPORTED')
  })
})

describe('createContentAssetRegionalCopyPort', () => {
  it('offline (no key): honest local-placeholder identity, obviously-placeholder copy, never touches the network', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const port = createContentAssetRegionalCopyPort('tenant-1')
    expect(port.identity.providerId).toBe('local-placeholder-copy')
    expect(port.identity.providerId).not.toBe('openai-copy')

    const submitted = await port.submit({
      request: copyInput('zh-CN'), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })
    expect(submitted.status).toBe('SUCCEEDED')
    if (submitted.status !== 'SUCCEEDED') throw new Error('unreachable')
    const persisted = await port.persist({ output: submitted.output, signal: abortSignal() })
    expect(persisted.summary.text).toContain('占位')
    expect(persisted.disclaimer.text).toContain('占位')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('offline (no key): carries an observed visible feature through as a HARD claim citing its own evidence — the feature page is never empty', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const port = createContentAssetRegionalCopyPort('tenant-1')
    const submitted = await port.submit({
      request: copyInputWithFeature('zh-CN'), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })
    expect(submitted.status).toBe('SUCCEEDED')
    if (submitted.status !== 'SUCCEEDED') throw new Error('unreachable')
    const persisted = await port.persist({ output: submitted.output, signal: abortSignal() })
    expect(persisted.visibleFeatures).toEqual([
      { claimStrength: 'HARD', text: 'USB-C port visible on the side panel', evidenceBlockIds: [identityEvidenceId] },
    ])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('offline (no key) with requireProvider: refuses to run instead of producing placeholder copy', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const port = createContentAssetRegionalCopyPort('tenant-1', { requireProvider: true })
    expect(port.identity.providerId).toBe('local-placeholder-copy')

    await expect(port.submit({
      request: copyInput('zh-CN'), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })).rejects.toMatchObject({ message: 'CONTENT_ASSET_REGIONAL_COPY_PROVIDER_REQUIRED' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('live mode (key configured) ignores requireProvider — a configured provider is never blocked', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn(async () => chatResponse({
      title: 'ANKER PRIME A2345', summary: 'Real summary.', disclaimer: 'Real disclaimer.', cta: 'Real CTA.',
    })))

    const port = createContentAssetRegionalCopyPort('tenant-1', { requireProvider: true })
    const submitted = await port.submit({
      request: copyInput('en-US'), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })
    expect(submitted.status).toBe('SUCCEEDED')
  })

  it('live mode (key configured) fails the job when the call fails, without substituting filler copy', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    const fetchMock = vi.fn(async () => new Response('server error', { status: 500 }))
    vi.stubGlobal('fetch', fetchMock)

    const port = createContentAssetRegionalCopyPort('tenant-1')
    expect(port.identity.providerId).toBe('openai-copy')

    await expect(port.submit({
      request: copyInput('en-US'), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })).rejects.toMatchObject({ message: 'CONTENT_ASSET_REGIONAL_COPY_CALL_FAILED' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('live mode succeeds with a real response (regression smoke test)', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn(async () => chatResponse({
      title: 'ANKER PRIME A2345', summary: 'Real generated summary.', disclaimer: 'Real disclaimer.', cta: 'Real CTA.',
    })))

    const port = createContentAssetRegionalCopyPort('tenant-1')
    const submitted = await port.submit({
      request: copyInput('en-US'), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })
    expect(submitted.status).toBe('SUCCEEDED')
    if (submitted.status !== 'SUCCEEDED') throw new Error('unreachable')
    const persisted = await port.persist({ output: submitted.output, signal: abortSignal() })
    expect(persisted.summary.text).toBe('Real generated summary.')
  })

  it('live mode: carries an observed visible feature through as a HARD claim citing its own evidence, not model-invented text', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    // The chat mock deliberately returns no "features" key at all (matching the real system prompt,
    // which only ever asks the model for title/summary/disclaimer/cta) — proving the feature comes
    // from the vision-observed productProfile, never from the copy model's own output.
    vi.stubGlobal('fetch', vi.fn(async () => chatResponse({
      title: 'ANKER PRIME A2345', summary: 'Real summary.', disclaimer: 'Real disclaimer.', cta: 'Real CTA.',
    })))

    const port = createContentAssetRegionalCopyPort('tenant-1')
    const submitted = await port.submit({
      request: copyInputWithFeature('en-US'), requestKeyHash: 'k'.repeat(10), idempotencyKey: 'k'.repeat(10), signal: abortSignal(),
    })
    expect(submitted.status).toBe('SUCCEEDED')
    if (submitted.status !== 'SUCCEEDED') throw new Error('unreachable')
    const persisted = await port.persist({ output: submitted.output, signal: abortSignal() })
    expect(persisted.visibleFeatures).toEqual([
      { claimStrength: 'HARD', text: 'USB-C port visible on the side panel', evidenceBlockIds: [identityEvidenceId] },
    ])
  })
})
