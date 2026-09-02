import { describe, expect, it } from 'vitest'
import type { JobProcessor } from './job-processor.js'
import { createProcessorRegistry } from './processor-registry.js'

describe('createProcessorRegistry', () => {
  it('registers echo only outside production', () => {
    expect(createProcessorRegistry('development').has('system.test.echo.v1')).toBe(true)
    expect(createProcessorRegistry('production').has('system.test.echo.v1')).toBe(false)
  })

  it('registers the supplied product parse processor in every environment', () => {
    const productParse = { execute: async () => ({
      type: 'product.parse.v1' as const,
      payload: {
        productId: '00000000-0000-4000-8000-000000000001',
        productFileId: '00000000-0000-4000-8000-000000000002',
        knowledgeVersionCount: 1,
      },
    }) } satisfies JobProcessor

    const registry = createProcessorRegistry('production', { productParse })

    expect(registry.get('product.parse.v1')).toBe(productParse)
  })

  it('registers the supplied product evidence processor in every environment', () => {
    const productEvidence = { execute: async () => ({
      type: 'product.prepare-evidence.v2' as const,
      payload: {
        productId: '00000000-0000-4000-8000-000000000001',
        productFileId: '00000000-0000-4000-8000-000000000002',
        sourceFileSha256: 'a'.repeat(64),
        businessOutcome: 'NEEDS_OCR' as const,
        profiles: ['METADATA', 'TABLE', 'TEXT'] as const,
        blockCount: 0,
      },
      evidence: {} as never,
    }) }

    const registry = createProcessorRegistry('production', { productEvidence })

    expect(registry.get('product.prepare-evidence.v2')).toBe(productEvidence)
  })

  it('registers the supplied text generation processor in every environment', () => {
    const textGeneration = { execute: async () => ({
      type: 'content.generate-text.v1' as const,
      payload: {
        assetId: '00000000-0000-4000-8000-000000000001',
        assetVersionNumber: 1,
        generationRecordId: '00000000-0000-4000-8000-000000000002',
      },
    }) } satisfies JobProcessor

    const registry = createProcessorRegistry('production', { textGeneration })

    expect(registry.get('content.generate-text.v1')).toBe(textGeneration)
  })

  it('registers a supplied buyer-discovery processor without enabling one implicitly', () => {
    const buyerDiscovery = { execute: async () => ({
      type: 'buyer.discovery.v1' as const,
      payload: {
        discoveryRunId: 'discovery-run:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        candidateCount: 0,
      },
    }) } satisfies JobProcessor

    expect(createProcessorRegistry('production').has('buyer.discovery.v1')).toBe(false)
    expect(createProcessorRegistry('production', { buyerDiscovery }).get('buyer.discovery.v1')).toBe(buyerDiscovery)
  })
})
