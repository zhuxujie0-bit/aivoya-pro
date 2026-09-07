import { randomUUID } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { OpenAiCompatibleLlmProvider } from './openai-compatible-llm-provider.js'

const input = {
  schemaName: 'knowledge_entries',
  jsonSchema: {
    type: 'object',
    properties: { entries: { type: 'array', items: { type: 'string' } } },
    required: ['entries'],
    additionalProperties: false,
  },
  messages: [
    { role: 'system' as const, content: 'Return grounded entries.' },
    { role: 'user' as const, content: 'segments: []' },
  ],
  parse(value: unknown) {
    if (!value || typeof value !== 'object' || !('entries' in value)
      || !Array.isArray(value.entries) || value.entries.some((entry) => typeof entry !== 'string')) {
      throw new Error('schema mismatch')
    }
    return { entries: value.entries as string[] }
  },
}

describe('OpenAiCompatibleLlmProvider', () => {
  it('sends strict JSON Schema and returns validated value with typed token usage', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content: '{"entries":[]}', refusal: null } }],
      usage: { prompt_tokens: 10, completion_tokens: 4 },
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    const provider = createProvider(fetcher)

    await expect(provider.completeStructured(input, context())).resolves.toEqual({
      value: { entries: [] }, usage: { inputTokens: 10, outputTokens: 4 },
    })
    expect(fetcher).toHaveBeenCalledOnce()
    const [url, request] = fetcher.mock.calls[0]!
    expect(url).toBe('https://llm.invalid/v1/chat/completions')
    expect(request).toMatchObject({
      method: 'POST',
      headers: { authorization: 'Bearer test-secret', 'content-type': 'application/json' },
    })
    expect(JSON.parse(String(request?.body))).toMatchObject({
      model: 'test-model',
      messages: input.messages,
      max_completion_tokens: 512,
      response_format: {
        type: 'json_schema',
        json_schema: { name: input.schemaName, strict: true, schema: input.jsonSchema },
      },
    })
  })

  it('budgets image transport separately and preserves multimodal wire fields', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content: '{"entries":[]}', refusal: null } }],
      usage: { prompt_tokens: 20, completion_tokens: 4 },
    }), { status: 200 }))
    const provider = createProvider(fetcher, { maxInputCharacters: 5_000 })
    const imageUrl = `data:image/jpeg;base64,${'A'.repeat(20_000)}`

    await provider.completeStructured({
      ...input,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'visual evidence' },
          { type: 'image_url', imageUrl: { url: imageUrl, detail: 'high' } },
        ],
      }],
    }, context())

    const sent = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))
    expect(sent.messages).toEqual([{
      role: 'user',
      content: [
        { type: 'text', text: 'visual evidence' },
        { type: 'image_url', image_url: { url: imageUrl, detail: 'high' } },
      ],
    }])
  })

  it('rejects an unbounded image payload before fetch', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const provider = createProvider(fetcher, { maxInputCharacters: 5_000 })

    await expect(provider.completeStructured({
      ...input,
      messages: [{
        role: 'user',
        content: [{
          type: 'image_url',
          imageUrl: { url: `data:image/jpeg;base64,${'A'.repeat(160_001)}` },
        }],
      }],
    }, context())).rejects.toMatchObject({ code: 'LLM_INPUT_TOO_LARGE', retryable: false })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it.each([
    [401, 'LLM_AUTHENTICATION_FAILED', false],
    [408, 'LLM_TIMEOUT', true],
    [429, 'LLM_THROTTLED', true],
    [503, 'LLM_UNAVAILABLE', true],
  ] as const)('maps HTTP %s without leaking credentials or prompts', async (status, code, retryable) => {
    const provider = createProvider(vi.fn<typeof fetch>().mockResolvedValue(new Response('provider details', { status })))
    const error = await provider.completeStructured(input, context()).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code, retryable })
    expect(JSON.stringify(error)).not.toMatch(/test-secret|segments|grounded/i)
  })

  it('tells quota exhaustion apart from a rejected credential on 403', async () => {
    // Kimi answers 403 with a monthly-usage-limit message when the pool is spent. Reporting that as
    // authentication sends the operator to re-login when the remedy is waiting or buying capacity —
    // and marks retryable=false on a condition that a later billing cycle resolves by itself.
    const quota = createProvider(vi.fn<typeof fetch>().mockResolvedValue(new Response(
      '{"error":{"message":"You\'ve reached your monthly usage limit for this billing cycle."}}',
      { status: 403 },
    )))
    await expect(quota.completeStructured(input, context()))
      .rejects.toMatchObject({ code: 'LLM_THROTTLED', retryable: true })

    const denied = createProvider(vi.fn<typeof fetch>().mockResolvedValue(new Response(
      '{"error":{"message":"invalid api key"}}',
      { status: 403 },
    )))
    await expect(denied.completeStructured(input, context()))
      .rejects.toMatchObject({ code: 'LLM_AUTHENTICATION_FAILED', retryable: false })
  })

  it('maps caller abort and provider timeout separately', async () => {
    const pending = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true })
    }))
    const caller = new AbortController()
    caller.abort()
    await expect(createProvider(pending).completeStructured(input, context(caller.signal)))
      .rejects.toMatchObject({ code: 'LLM_ABORTED', retryable: false })
    await expect(createProvider(pending, { timeoutMs: 5 }).completeStructured(input, context()))
      .rejects.toMatchObject({ code: 'LLM_TIMEOUT', retryable: true })
  })

  it('preserves timeout as the first abort cause when the caller aborts before rejection settles', async () => {
    vi.useFakeTimers()
    try {
      const pending = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          setTimeout(() => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), 10)
        }, { once: true })
      }))
      const caller = new AbortController()
      const completion = createProvider(pending, { timeoutMs: 5 })
        .completeStructured(input, context(caller.signal))
      const assertion = expect(completion).rejects.toMatchObject({ code: 'LLM_TIMEOUT', retryable: true })
      await vi.advanceTimersByTimeAsync(5)
      caller.abort()
      await vi.advanceTimersByTimeAsync(10)
      await assertion
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    [new Response('not-json', { status: 200 }), 'non-JSON response'],
    [new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"wrong":true}', refusal: null } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 }), 'schema mismatch'],
    [new Response(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '{"entries":[]}', refusal: null } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 }), 'incomplete output'],
    [new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"entries":[]}', refusal: 'cannot comply' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 }), 'refusal'],
  ])('rejects invalid structured output: %s', async (response) => {
    const provider = createProvider(vi.fn<typeof fetch>().mockResolvedValue(response))
    await expect(provider.completeStructured(input, context()))
      .rejects.toMatchObject({ code: 'LLM_INVALID_RESPONSE', retryable: false })
  })

  it('rejects prompts over the configured character boundary before fetch', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const provider = createProvider(fetcher, { maxInputCharacters: 4 })
    await expect(provider.completeStructured(input, context()))
      .rejects.toMatchObject({ code: 'LLM_INPUT_TOO_LARGE', retryable: false })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('normalizes the base path and rejects query or fragment configuration', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content: '{"entries":[]}', refusal: null } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }), { status: 200 }))
    const provider = new OpenAiCompatibleLlmProvider({
      baseUrl: 'https://llm.invalid/v1///', apiKey: 'secret', model: 'model', timeoutMs: 1_000,
      maxInputCharacters: 1_000, maxOutputTokens: 100, fetch: fetcher,
    })
    await provider.completeStructured(input, context())
    expect(fetcher).toHaveBeenCalledWith('https://llm.invalid/v1/chat/completions', expect.anything())
    expect(() => new OpenAiCompatibleLlmProvider({
      baseUrl: 'https://llm.invalid/v1?token=secret', apiKey: 'secret', model: 'model', timeoutMs: 1_000,
      maxInputCharacters: 1_000, maxOutputTokens: 100,
    })).toThrow(/base URL/i)
  })
  it('passes vendor fields through and refuses ones that would change what is being asked', async () => {
    // A reasoning model that thinks unless told not to needs somewhere to be told, and the switch is
    // named differently at every vendor.
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content: '{"entries":[]}', refusal: null } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }), { status: 200 }))
    const provider = new OpenAiCompatibleLlmProvider({
      baseUrl: 'https://llm.invalid/v1', apiKey: 'secret', model: 'model', timeoutMs: 1_000,
      maxInputCharacters: 1_000, maxOutputTokens: 100, fetch: fetcher,
      vendorRequestFields: { thinking: { type: 'disabled' } },
    })
    await provider.completeStructured(input, context())
    const sent = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))
    expect(sent.thinking).toEqual({ type: 'disabled' })
    expect(sent.response_format.json_schema.strict).toBe(true)

    // Refused when the provider is constructed, not when a request is sent: a schema that could be
    // overwritten from configuration would leave every type in this package claiming a guarantee it
    // no longer has.
    expect(() => new OpenAiCompatibleLlmProvider({
      baseUrl: 'https://llm.invalid/v1', apiKey: 'secret', model: 'model', timeoutMs: 1_000,
      maxInputCharacters: 1_000, maxOutputTokens: 100,
      vendorRequestFields: { response_format: { type: 'text' } },
    })).toThrow(/response_format/)
  })
})

function createProvider(fetcher: typeof fetch, overrides: { timeoutMs?: number; maxInputCharacters?: number } = {}) {
  return new OpenAiCompatibleLlmProvider({
    baseUrl: 'https://llm.invalid/v1',
    apiKey: 'test-secret',
    model: 'test-model',
    timeoutMs: overrides.timeoutMs ?? 1_000,
    maxInputCharacters: overrides.maxInputCharacters ?? 10_000,
    maxOutputTokens: 512,
    fetch: fetcher,
  })
}

function context(signal = new AbortController().signal) {
  return { tenantId: randomUUID(), requestId: randomUUID(), signal }
}
