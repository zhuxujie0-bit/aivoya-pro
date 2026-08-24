import { LlmProviderError } from '@aivoya/provider-sdk'
import { describe, expect, it, vi } from 'vitest'

import {
  OpenAiCompatibleRegionalCopyModelPortFactory,
  regionalCopyProviderConfigFromEnv,
  type RegionalCopyProviderConfig,
} from './content-asset-regional-copy-model.js'

const identityEvidenceId = `visual:${'a'.repeat(64)}`
const featureEvidenceId = `visual:${'b'.repeat(64)}`

describe('OpenAiCompatibleRegionalCopyModelPortFactory', () => {
  it.each([
    ['minimax', {
      thinking: { type: 'disabled' },
      max_completion_tokens: 2_000,
    }],
    ['deepseek', {
      thinking: { type: 'disabled' },
      response_format: { type: 'json_object' },
      max_tokens: 2_000,
    }],
    ['openai-compatible', {
      max_completion_tokens: 2_000,
      response_format: expect.objectContaining({
        type: 'json_schema',
        json_schema: expect.objectContaining({ strict: true }),
      }),
    }],
  ] as const)('sends the explicit %s structured-output dialect', async (provider, expectedFields) => {
    let sent!: Record<string, unknown>
    let headers!: Headers
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body)) as Record<string, unknown>
      headers = new Headers(init?.headers)
      return response(modelResponse('zh-CN'))
    })
    const factory = new OpenAiCompatibleRegionalCopyModelPortFactory(
      config(provider),
      fetcher as typeof fetch,
    )

    const value = await factory.create(executionContext()).generate(modelRequest('zh-CN'))

    expect(value).toEqual(modelResponse('zh-CN'))
    expect(sent).toMatchObject({
      model: `${provider}-model`,
      messages: [expect.objectContaining({ role: 'system' }), expect.objectContaining({ role: 'user' })],
      ...expectedFields,
    })
    expect(JSON.stringify(sent)).not.toContain('supplier-secret')
    expect(headers.has('x-aivoya-request-id')).toBe(false)
    expect(headers.has('x-aivoya-tenant-id')).toBe(false)
    expect(factory.profile).toEqual({
      provider,
      model: `${provider}-model`,
      modelProfileVersion: `${provider}/profile-1`,
    })
  })

  it('keeps locale generation independent and carries the same immutable facts into each prompt', async () => {
    const prompts: string[] = []
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> }
      prompts.push(body.messages.at(-1)!.content)
      return response(modelResponse(prompts.length === 1 ? 'zh-CN' : 'en-US'))
    })
    const port = new OpenAiCompatibleRegionalCopyModelPortFactory(
      config('openai-compatible'),
      fetcher as typeof fetch,
    ).create(executionContext())

    await port.generate(modelRequest('zh-CN'))
    await port.generate(modelRequest('en-US'))

    expect(prompts[0]).toContain('Generate directly for zh-CN; do not translate')
    expect(prompts[1]).toContain('Generate directly for en-US; do not translate')
    expect(prompts[0]).toContain('A2345')
    expect(prompts[1]).toContain('A2345')
    expect(prompts[0]).not.toBe(prompts[1])
  })

  it('maps provider failures to safe errors without exposing keys or response bodies', async () => {
    const fetcher = vi.fn(async () => new Response('private launch copy and sk-provider-secret', { status: 503 }))
    const port = new OpenAiCompatibleRegionalCopyModelPortFactory(
      { ...config('deepseek'), apiKey: 'sk-provider-secret' },
      fetcher as typeof fetch,
    ).create(executionContext())

    const error = await port.generate(modelRequest('en-US')).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(LlmProviderError)
    expect(error).toMatchObject({ code: 'LLM_UNAVAILABLE', retryable: true })
    expect(String(error)).not.toContain('sk-provider-secret')
    expect(String(error)).not.toContain('private launch copy')
  })

  it('rejects a provider URL that embeds credentials before any request is sent', () => {
    expect(() => new OpenAiCompatibleRegionalCopyModelPortFactory({
      ...config('openai-compatible'),
      baseUrl: 'https://user:password@llm.example/v1',
    })).toThrow(/credentials/u)
  })

  it('requires an explicit environment profile and never chooses a production model by default', () => {
    expect(regionalCopyProviderConfigFromEnv({})).toBeUndefined()
    expect(regionalCopyProviderConfigFromEnv({
      REGIONAL_COPY_PROVIDER: 'deepseek',
      REGIONAL_COPY_BASE_URL: 'https://api.deepseek.example/v1',
      REGIONAL_COPY_API_KEY: 'deepseek-key',
      REGIONAL_COPY_MODEL: 'deepseek-v4-flash',
      REGIONAL_COPY_MODEL_PROFILE_VERSION: 'deepseek/v4-flash/non-thinking-v1',
      REGIONAL_COPY_THINKING: 'disabled',
      REGIONAL_COPY_TIMEOUT_MS: '45000',
      REGIONAL_COPY_MAX_OUTPUT_TOKENS: '2048',
    })).toEqual({
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.example/v1',
      apiKey: 'deepseek-key',
      model: 'deepseek-v4-flash',
      modelProfileVersion: 'deepseek/v4-flash/non-thinking-v1',
      thinking: 'disabled',
      timeoutMs: 45_000,
      maxOutputTokens: 2_048,
    })
    expect(() => regionalCopyProviderConfigFromEnv({
      REGIONAL_COPY_PROVIDER: 'minimax',
      REGIONAL_COPY_MODEL: 'MiniMax-M3',
    })).toThrow(/REGIONAL_COPY_BASE_URL.*REGIONAL_COPY_API_KEY.*REGIONAL_COPY_MODEL_PROFILE_VERSION/u)
  })
})

function config(provider: RegionalCopyProviderConfig['provider']): RegionalCopyProviderConfig {
  const common = {
    baseUrl: 'https://llm.example/v1',
    apiKey: 'test-key',
    model: `${provider}-model`,
    modelProfileVersion: `${provider}/profile-1`,
    timeoutMs: 10_000,
    maxOutputTokens: 2_000,
  }
  if (provider === 'minimax') return { ...common, provider, thinking: 'disabled' }
  if (provider === 'deepseek') return { ...common, provider, thinking: 'disabled' }
  return { ...common, provider }
}

function executionContext() {
  return {
    tenantId: '00000000-0000-4000-8000-000000000001',
    requestId: '00000000-0000-4000-8000-000000000002',
    signal: new AbortController().signal,
  }
}

function modelRequest(locale: 'zh-CN' | 'en-US') {
  return {
    locale,
    profileReviewStatus: 'PENDING_REVIEW' as const,
    productProfile: {
      schemaVersion: 'content-asset-product-profile/1' as const,
      productName: {
        state: 'OBSERVED' as const,
        value: 'ANKER PRIME A2345',
        evidenceBlockIds: [identityEvidenceId],
        confidence: 0.98,
      },
      category: { state: 'UNKNOWN' as const, reason: 'No category label is readable' },
      visibleFeatures: [{
        state: 'OBSERVED' as const,
        value: 'two visible USB-C ports',
        evidenceBlockIds: [featureEvidenceId],
        confidence: 0.95,
      }],
      sensitiveFindings: [],
    },
    evidenceRefs: [
      { evidenceBlockId: identityEvidenceId, category: 'PRODUCT_IDENTITY' as const, publicUse: 'ALLOW' as const },
      { evidenceBlockId: featureEvidenceId, category: 'INTERFACE' as const, publicUse: 'ALLOW' as const },
    ],
    immutableFacts: [{ factId: 'model-number', value: 'A2345', evidenceBlockIds: [identityEvidenceId] }],
    regionProfileVersion: `region-${locale}/1`,
    promptProfileVersion: 'prompt/1',
    modelProfileVersion: 'openai-compatible/profile-1',
    semanticPrecedence: [
      'FACT_AND_COMPLIANCE', 'LOCALE', 'COMPANY_VOICE', 'PRODUCT_FAMILY', 'GENERIC',
    ] as const,
  }
}

function modelResponse(locale: 'zh-CN' | 'en-US') {
  return {
    title: { claimStrength: 'HARD', text: 'ANKER PRIME A2345', evidenceBlockIds: [identityEvidenceId] },
    summary: {
      claimStrength: 'SOFT',
      text: locale === 'zh-CN' ? '清晰呈现可见产品信息。' : 'A clear presentation of visible product details.',
      evidenceBlockIds: [],
    },
    visibleFeatures: [{
      claimStrength: 'HARD',
      text: locale === 'zh-CN' ? '可见两个 USB-C 接口' : 'Two visible USB-C ports',
      evidenceBlockIds: [featureEvidenceId],
    }],
    disclaimer: {
      claimStrength: 'SOFT',
      text: locale === 'zh-CN' ? '正式规格以后续资料为准。' : 'Formal specifications require supporting documents.',
      evidenceBlockIds: [],
    },
    cta: {
      claimStrength: 'SOFT',
      text: locale === 'zh-CN' ? '联系我们获取核验资料。' : 'Contact us for verified product details.',
      evidenceBlockIds: [],
    },
  }
}

function response(value: unknown): Response {
  return new Response(JSON.stringify({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }],
    usage: { prompt_tokens: 30, completion_tokens: 20 },
  }), { status: 200, headers: { 'content-type': 'application/json' } })
}
