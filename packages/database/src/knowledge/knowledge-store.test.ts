import { describe, expect, it, vi } from 'vitest'

import { KnowledgeStore } from './knowledge-store.js'

describe('KnowledgeStore.readExtractionEvidence', () => {
  it('returns only the provider-neutral exact read model', async () => {
    const queryRaw = vi.fn().mockResolvedValue([{
      id: 'parse-1',
      tenantId: 'tenant-1',
      productId: 'product-1',
      productFileId: 'file-1',
      fileProductId: 'product-1',
      fileStatus: 'PARSED',
      fileDeletedAt: null,
      sourceFileSha256: 'd'.repeat(64),
    }])
    const tx = {
      $queryRaw: queryRaw,
      knowledgeVersion: {
        findMany: vi.fn().mockResolvedValue([{
          id: 'version-1',
          tenantId: 'tenant-1',
          entryId: 'entry-1',
          sourceParseJobId: 'parse-1',
          title: 'Fact',
          body: 'Body',
          confidence: 90,
          origin: 'AI_EXTRACTED',
          createdAt: new Date('2026-08-13T00:00:00.000Z'),
          entry: { productId: 'product-1', dimension: 'FACTS' },
          evidence: [{
            id: 'evidence-1',
            tenantId: 'tenant-1',
            productFileId: 'file-1',
            locatorType: 'PAGE',
            pageNumber: 2,
            paragraphNumber: null,
            tableNumber: null,
            slideNumber: null,
            sheetName: null,
            cellRange: null,
            startOffset: null,
            endOffset: null,
            startMs: null,
            endMs: null,
            excerpt: 'Excerpt',
            excerptSha256: 'a'.repeat(64),
            confidence: 88,
            createdAt: new Date('2026-08-13T00:00:01.000Z'),
            providerResponse: { secret: true },
          }, {
            id: 'evidence-2', tenantId: 'tenant-1', productFileId: 'file-1',
            locatorType: 'PARAGRAPH', paragraphNumber: 3, tableNumber: null,
            pageNumber: null, slideNumber: null, sheetName: null, cellRange: null,
            startOffset: null, endOffset: null, startMs: null, endMs: null,
            excerpt: 'Paragraph excerpt', excerptSha256: 'b'.repeat(64), confidence: 89,
            createdAt: new Date('2026-08-13T00:00:02.000Z'),
          }, {
            id: 'evidence-3', tenantId: 'tenant-1', productFileId: 'file-1',
            locatorType: 'TABLE', paragraphNumber: null, tableNumber: 2,
            pageNumber: null, slideNumber: null, sheetName: null, cellRange: null,
            startOffset: null, endOffset: null, startMs: null, endMs: null,
            excerpt: 'Table excerpt', excerptSha256: 'c'.repeat(64), confidence: 90,
            createdAt: new Date('2026-08-13T00:00:03.000Z'),
          }],
          providerResponse: { secret: true },
        }]),
      },
    }

    const result = await new KnowledgeStore().readExtractionEvidence(tx as never, {
      parseJobId: 'parse-1',
      productId: 'product-1',
      productFileId: 'file-1',
    })

    expect(result).toEqual({
      tenantId: 'tenant-1',
      productId: 'product-1',
      productFileId: 'file-1',
      parseJobId: 'parse-1',
      sourceFileSha256: 'd'.repeat(64),
      versions: [{
        id: 'version-1',
        entryId: 'entry-1',
        dimension: 'FACTS',
        title: 'Fact',
        body: 'Body',
        confidence: 90,
        origin: 'AI_EXTRACTED',
        createdAt: new Date('2026-08-13T00:00:00.000Z'),
        evidence: [{
          id: 'evidence-1',
          productFileId: 'file-1',
          locator: { type: 'PAGE', pageNumber: 2 },
          excerpt: 'Excerpt',
          excerptSha256: 'a'.repeat(64),
          confidence: 88,
          createdAt: new Date('2026-08-13T00:00:01.000Z'),
        }, {
          id: 'evidence-2', productFileId: 'file-1',
          locator: { type: 'PARAGRAPH', paragraphNumber: 3 },
          excerpt: 'Paragraph excerpt', excerptSha256: 'b'.repeat(64), confidence: 89,
          createdAt: new Date('2026-08-13T00:00:02.000Z'),
        }, {
          id: 'evidence-3', productFileId: 'file-1',
          locator: { type: 'TABLE', tableNumber: 2 },
          excerpt: 'Table excerpt', excerptSha256: 'c'.repeat(64), confidence: 90,
          createdAt: new Date('2026-08-13T00:00:03.000Z'),
        }],
      }],
    })
    expect(JSON.stringify(result)).not.toContain('secret')
    expect(JSON.stringify(result)).not.toContain('objectKey')
    expect(queryRaw).toHaveBeenCalledTimes(1)
    expect(String(queryRaw.mock.calls[0]?.[0])).toContain('FOR UPDATE OF pj, pf')
  })
})
