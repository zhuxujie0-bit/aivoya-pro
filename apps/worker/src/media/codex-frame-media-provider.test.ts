import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ImageGenerator } from '@aivoya/media-engine'
import type { MediaProviderRequest } from '@aivoya/media-engine/media-provider'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  CodexFrameMediaProvider,
  resolveFactoryTourFrameProvider,
} from './codex-frame-media-provider.js'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('factory-tour frame provider resolution', () => {
  it('defaults to OpenAI when no provider is configured', () => {
    expect(resolveFactoryTourFrameProvider(undefined)).toBe('openai')
  })

  it('accepts the explicit codex-cli opt-in', () => {
    expect(resolveFactoryTourFrameProvider('codex-cli')).toBe('codex-cli')
  })

  it('rejects unknown provider values', () => {
    expect(() => resolveFactoryTourFrameProvider('unknown-provider'))
      .toThrow('FACTORY_TOUR_FRAME_PROVIDER_INVALID')
  })
})

describe('factory-tour frame provider error classification', () => {
  it.each([
    ['OPENAI_IMAGE_GENERATION_FAILED:HTTP_401', 'MEDIA_PROVIDER_AUTHENTICATION_FAILED', false],
    ['OPENAI_IMAGE_GENERATION_FAILED:HTTP_400', 'MEDIA_PROVIDER_INPUT_REJECTED', false],
    ['OPENAI_IMAGE_GENERATION_FAILED:HTTP_429', 'MEDIA_PROVIDER_THROTTLED', true],
  ] as const)('classifies %s as %s', async (message, code, retryable) => {
    vi.stubEnv('FACTORY_TOUR_FRAME_PROVIDER', 'openai')
    const directory = await mkdtemp(join(tmpdir(), 'aivoya-frame-provider-test-'))
    const generator: ImageGenerator = {
      async generate() {
        throw new Error(message)
      },
    }
    const provider = new CodexFrameMediaProvider({ generator, cacheDirectory: directory })

    try {
      await expect(provider.generate(frameRequest())).rejects.toMatchObject({ code, retryable })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})

function frameRequest(): MediaProviderRequest {
  return {
    request: {
      kind: 'IMAGE',
      aspectRatio: '16:9',
    } as MediaProviderRequest['request'],
    promptSpec: {
      prompt: 'Keep the product visible.',
    } as MediaProviderRequest['promptSpec'],
    references: [],
    idempotencyKey: 'frame-provider-test',
    signal: new AbortController().signal,
  }
}
