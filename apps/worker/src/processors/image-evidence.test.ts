import { readFileSync } from 'node:fs'

import type { LlmProvider } from '@aivoya/provider-sdk'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

import type { ExtractedVisual } from '../extractors/extractor.types.js'
import {
  extractImageEvidence,
  visionAdapterMaxInputCharacters,
  type ImageEvidenceProvider,
} from './image-evidence.js'

function materialFixture(name: string): Uint8Array {
  const encoded = readFileSync(new URL(`../../../../test/fixtures/product-materials/${name}.b64`, import.meta.url), 'utf8')
  return Buffer.from(encoded.trim(), 'base64')
}

describe('extractImageEvidence', () => {
  it('uses the injected server-side multimodal provider and returns grounded visual/OCR evidence', async () => {
    const visual: ExtractedVisual = {
      id: 'visual-000001', mimeType: 'image/png', bytes: materialFixture('product.png'),
      locator: { type: 'VISUAL', visualNumber: 1 },
    }
    let received: Parameters<LlmProvider['completeStructured']>[0] | undefined
    const llm: LlmProvider = {
      completeStructured: vi.fn(async (input) => {
        received = input
        return {
          value: input.parse({ observations: [{ visualIndex: 0, text: 'Visible industrial gear teeth and circular bore' }] }),
          usage: { inputTokens: 10, outputTokens: 8 },
        }
      }),
    }

    const result = await extractImageEvidence(provider(llm), [visual], {
      tenantId: 'tenant', requestId: 'request', signal: new AbortController().signal,
    })

    expect(received?.schemaName).toBe('image_visual_evidence_v1')
    expect(received?.messages[1]?.content).toEqual([
      { type: 'text', text: expect.stringContaining('visible text and observable product properties') },
      { type: 'image_url', imageUrl: { url: expect.stringMatching(/^data:image\/jpeg;base64,/u), detail: 'low' } },
    ])
    expect(result.provenance).toEqual({
      providerKey: 'openai-compatible-vision', model: 'gpt-5.6-luna',
      profileVersion: 'product-image-evidence/2', adapterVersion: 'openai-compatible/chat-completions-v1',
    })
    expect(result.segments).toEqual([{
      id: 'visual-segment-000001',
      text: 'Image visual evidence: Visible industrial gear teeth and circular bore',
      locator: { type: 'VISUAL', visualNumber: 1 },
    }])
  })

  it('rejects empty or out-of-range model observations instead of fabricating evidence', async () => {
    const visual: ExtractedVisual = {
      id: 'visual-000001', mimeType: 'image/webp', bytes: materialFixture('product.webp'),
      locator: { type: 'VISUAL', visualNumber: 1 },
    }
    const llm: LlmProvider = {
      completeStructured: vi.fn(async (input) => ({
        value: input.parse({ observations: [{ visualIndex: 9, text: 'invented' }] }),
        usage: { inputTokens: 1, outputTokens: 1 },
      })),
    }
    await expect(extractImageEvidence(provider(llm), [visual], {
      tenantId: 'tenant', requestId: 'request', signal: new AbortController().signal,
    })).rejects.toThrow('invalid visual extraction')
  })

  it('decodes and deterministically normalizes accepted raster bytes to the provider transport budget', async () => {
    let imageUrl = ''
    const llm: LlmProvider = {
      completeStructured: vi.fn(async (input) => {
        const content = input.messages[1]?.content
        if (Array.isArray(content)) imageUrl = content.find((part) => part.type === 'image_url')?.imageUrl.url ?? ''
        return { value: input.parse({ observations: [{ visualIndex: 0, text: 'Gear' }] }), usage: { inputTokens: 1, outputTokens: 1 } }
      }),
    }
    const budget = { maxTransportBytes: 4_096, maxDimension: 512, jpegQuality: 75 }
    const largeAcceptedPng = await sharp({
      create: { width: 1_600, height: 1_600, channels: 3, background: { r: 28, g: 89, b: 71 } },
    }).png({ compressionLevel: 0 }).toBuffer()
    expect(largeAcceptedPng.byteLength).toBeGreaterThan(4_800_000)
    await extractImageEvidence(provider(llm, budget), [{
      id: 'visual-000001', mimeType: 'image/png', bytes: largeAcceptedPng,
      locator: { type: 'VISUAL', visualNumber: 1 },
    }], { tenantId: 'tenant', requestId: 'request', signal: new AbortController().signal })

    const normalizedBytes = Buffer.from(imageUrl.split(',', 2)[1] ?? '', 'base64')
    expect(normalizedBytes.byteLength).toBeLessThanOrEqual(budget.maxTransportBytes)
    expect(visionAdapterMaxInputCharacters(budget.maxTransportBytes)).toBeGreaterThan(0)
  })
})

function provider(
  llm: LlmProvider,
  budget = { maxTransportBytes: 4_096, maxDimension: 512, jpegQuality: 75 },
): ImageEvidenceProvider {
  return {
    llm,
    identity: {
      providerKey: 'openai-compatible-vision', model: 'gpt-5.6-luna',
      profileVersion: 'product-image-evidence/2', adapterVersion: 'openai-compatible/chat-completions-v1',
    },
    budget,
  }
}
