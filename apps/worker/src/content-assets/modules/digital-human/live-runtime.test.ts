import { readFileSync } from 'node:fs'

import type { withTenantTransaction } from '@aivoya/database'
import { describe, expect, it, vi } from 'vitest'

import { HEYGEN_PRESET_AVATAR_IMAGE_URLS } from './live-config.js'
import { createDigitalHumanLiveRuntime } from './live-runtime.js'

const scriptSentences = [
  'Procurement teams can review this product using the documented information supplied for the current version.',
  'The available record describes a stainless steel housing and a documented input of 12 kW for evaluation.',
  'These details give technical reviewers a focused starting point for comparing the product with internal requirements.',
  'The description stays within the supplied material and does not assume a particular site or operating environment.',
  'Buyers can confirm how the stated housing material fits their maintenance practices and installation expectations.',
  'They can also compare the documented input with the electrical planning information prepared for their project.',
  'Any final selection can then follow the buyer organization’s own technical review and sourcing approval process.',
  'Further discussion can focus on configuration questions that are directly related to the documented product information.',
]
const REAL_MP4 = new Uint8Array(readFileSync(
  new URL('../../fixed/fixtures/factory-tour.mp4', import.meta.url),
))

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.toString()
  return input.url
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('createDigitalHumanLiveRuntime', () => {
  it('assembles the closed-world Luna + HeyGen v3 flow without a browser key or fallback', async () => {
    const calls: string[] = []
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input)
      calls.push(url)
      if (url === 'https://luna.example/v1/chat/completions') {
        return jsonResponse({
          choices: [{
            finish_reason: 'stop',
            message: { content: JSON.stringify({
              sentences: scriptSentences.map((text) => ({
                text, knowledgeVersionIds: ['version-one'], supportingSpan: text,
              })),
            }) },
          }],
          usage: { prompt_tokens: 321, completion_tokens: 145 },
        })
      }
      if (url === 'https://api.heygen.test/v3/voices/speech') {
        return jsonResponse({ data: {
          audio_url: 'https://files.heygen.test/audio.mp3', duration: 8.25,
        } })
      }
      if (url === 'https://api.heygen.test/v3/videos') {
        return jsonResponse({ data: { video_id: 'video-123' } }, 202)
      }
      if (url === 'https://api.heygen.test/v3/videos/video-123') {
        return jsonResponse({ data: {
          status: 'completed', video_url: 'https://files.heygen.test/video.mp4',
        } })
      }
      if (url === 'https://files.heygen.test/video.mp4') return new Response(REAL_MP4, {
        headers: { 'content-type': 'video/mp4', 'content-length': String(REAL_MP4.byteLength) },
      })
      throw new Error(`unexpected mock URL: ${url}`)
    })
    const tx = {
      knowledgeVersion: { findMany: vi.fn(async () => [{
        id: 'version-one', entryId: 'entry-one', versionNumber: 3,
        title: 'Rated input', body: scriptSentences.join('\n'),
        confidence: 94, origin: 'AI_EXTRACTED', evidence: [{ id: 'evidence-one' }],
        entry: { productId: '22222222-2222-4222-8222-222222222222' },
      }]) },
    }
    const runTransaction: typeof withTenantTransaction = async (_context, callback) => callback(tx as never)
    const runtime = createDigitalHumanLiveRuntime({
      config: {
        llm: {
          baseUrl: 'https://luna.example/v1', apiKey: 'llm-test-secret', model: 'gpt-5.6-luna',
          profileVersion: 'digital-human-script/en-grounded/2',
        },
        heyGen: {
          baseUrl: 'https://api.heygen.test', apiKey: 'heygen-test-secret', voiceId: 'voice-01',
          avatarImageUrl: HEYGEN_PRESET_AVATAR_IMAGE_URLS[0], cdnAllowedHosts: ['files.heygen.test'],
        },
      },
      fetch: fetcher,
      runTransaction,
      requestTimeoutMs: 1_000,
      downloadTimeoutMs: 1_000,
      maxPollAttempts: 2,
      pollIntervalMs: 0,
      sleep: vi.fn(async () => undefined),
      recordSubmitted: vi.fn(async () => undefined),
    })

    const output = await runtime.generate({
      tenantId: '11111111-1111-4111-8111-111111111111',
      productId: '22222222-2222-4222-8222-222222222222',
      requestId: 'request-one',
      executionBinding: {
        jobId: '33333333-3333-4333-8333-333333333333',
        generationRecordId: '44444444-4444-4444-8444-444444444444',
        generation: 3,
      },
      attemptNumber: 1,
      knowledgeVersionIds: ['version-one'],
      evidenceIds: ['evidence-one'],
      signal: new AbortController().signal,
    })

    expect(calls).toEqual([
      'https://luna.example/v1/chat/completions',
      'https://api.heygen.test/v3/voices/speech',
      'https://api.heygen.test/v3/videos',
      'https://api.heygen.test/v3/videos/video-123',
      'https://files.heygen.test/video.mp4',
    ])
    expect(output.videoId).toBe('video-123')
    expect(output.provenance.script.model).toEqual({
      providerId: 'openai-compatible', modelId: 'gpt-5.6-luna',
    })
    expect(output.provenance.render).toMatchObject({
      providerId: 'heygen', apiVersion: 'v3', profileVersion: 'heygen-image-avatar/1',
    })
    expect(output.bytes).toEqual(REAL_MP4)
  })
})
