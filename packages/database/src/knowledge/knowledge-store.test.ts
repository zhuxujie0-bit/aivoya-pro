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
            archiveEntryPath: null,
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

  it('reconstructs an archive member locator without losing its inner page coordinates', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{
        id: 'parse-1', tenantId: 'tenant-1', productId: 'product-1', productFileId: 'file-1',
        fileProductId: 'product-1', fileStatus: 'PARSED', fileDeletedAt: null,
        sourceFileSha256: 'b'.repeat(64),
      }]),
      knowledgeVersion: { findMany: vi.fn().mockResolvedValue([{
        id: 'version-1', entryId: 'entry-1', title: 'Archived fact', body: 'Body', confidence: 90,
        origin: 'AI_EXTRACTED', createdAt: new Date('2026-08-13T00:00:00.000Z'),
        entry: { productId: 'product-1', dimension: 'FACTS' },
        evidence: [{
          id: 'evidence-1', productFileId: 'file-1', locatorType: 'PAGE',
          archiveEntryPath: 'nested/source.pdf', pageNumber: 9, slideNumber: null,
          sheetName: null, cellRange: null, startOffset: null, endOffset: null, startMs: null, endMs: null,
          excerpt: 'Archived excerpt', excerptSha256: 'a'.repeat(64), confidence: 88,
          createdAt: new Date('2026-08-13T00:00:01.000Z'),
        }],
      }]) },
    }

    const result = await new KnowledgeStore().readExtractionEvidence(tx as never, {
      parseJobId: 'parse-1', productId: 'product-1', productFileId: 'file-1',
    })

    expect(result.versions[0]?.evidence[0]?.locator).toEqual({
      type: 'ARCHIVE_ENTRY',
      path: 'nested/source.pdf',
      locator: { type: 'PAGE', pageNumber: 9 },
    })
  })
})

describe('KnowledgeStore.commitExtraction archive provenance', () => {
  const context = { tenantId: 'tenant-1', actorId: 'actor-1', requestId: 'request-1' }
  const source = {
    id: 'parse-1', productId: 'product-1', productFileId: 'file-1',
    fileProductId: 'product-1', fileStatus: 'PROCESSING',
  }

  function input(path: string) {
    return {
      parseJobId: 'parse-1', productId: 'product-1', productFileId: 'file-1',
      entries: [{
        dimension: 'FACTS' as const, title: 'Archived fact', body: 'Body', confidence: 90,
        evidence: [{
          locator: {
            type: 'ARCHIVE_ENTRY' as const,
            path,
            locator: { type: 'PARAGRAPH' as const, paragraphNumber: 4 },
          },
          excerpt: 'Archived evidence', confidence: 91,
        }],
      }],
    }
  }

  it('persists the archive path separately from the existing inner locator columns', async () => {
    const createMany = vi.fn().mockResolvedValue({ count: 1 })
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([source]),
      knowledgeVersion: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({ id: 'version-1', createdAt: new Date('2026-09-01T00:00:00Z') }),
      },
      knowledgeEntry: { create: vi.fn().mockResolvedValue({}) },
      knowledgeEvidence: { createMany },
      productFile: { update: vi.fn().mockResolvedValue({}) },
    }
    const store = new KnowledgeStore(
      { append: vi.fn().mockResolvedValue(undefined) } as never,
      { append: vi.fn().mockResolvedValue(undefined) } as never,
    )

    await store.commitExtraction(tx as never, context as never, input('nested/source.pdf'))

    expect(createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({
      locatorType: 'PARAGRAPH', archiveEntryPath: 'nested/source.pdf', paragraphNumber: 4,
    })] })
  })

  it.each([
    '', '../escape.pdf', 'nested/../escape.pdf', '/absolute.pdf', 'C:/windows.pdf',
    'nested\\windows.pdf', 'nested//source.pdf', 'nested/\u0000source.pdf', 'x'.repeat(513),
  ])('rejects unsafe archive member path %j before opening a transaction', async (path) => {
    await expect(new KnowledgeStore().commitExtraction({} as never, context as never, input(path)))
      .rejects.toMatchObject({ code: 'KNOWLEDGE_EXTRACTION_INVALID' })
  })
})
