import { createHash } from 'node:crypto'

import type { withTenantTransaction } from '@aivoya/database'
import { describe, expect, it, vi } from 'vitest'

import { ContentAssetModuleOutputError } from '../types.js'
import { loadCurrentDigitalHumanKnowledge } from './current-knowledge.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const productId = '22222222-2222-4222-8222-222222222222'

describe('loadCurrentDigitalHumanKnowledge', () => {
  it('loads only the current active versions and fixes exact Knowledge provenance', async () => {
    const tx = {
      knowledgeEntry: {
        findMany: vi.fn(async () => [
          { id: 'entry-b', currentVersionNumber: 2 },
          { id: 'entry-a', currentVersionNumber: 4 },
        ]),
      },
      knowledgeVersion: {
        findMany: vi.fn(async () => [{
          id: 'version-a4',
          entryId: 'entry-a',
          versionNumber: 4,
          title: 'Rated input',
          body: 'The documented input is 12 kW.',
          confidence: 93,
          origin: 'AI_EXTRACTED',
          evidence: [{ id: 'evidence-b' }, { id: 'evidence-a' }],
        }]),
      },
    }
    const runTransaction: typeof withTenantTransaction = async (_context, callback) =>
      callback(tx as never)

    const result = await loadCurrentDigitalHumanKnowledge({
      tenantId,
      productId,
      requestId: 'request-one',
      runTransaction,
    })

    expect(tx.knowledgeEntry.findMany).toHaveBeenCalledWith({
      where: { tenantId, productId, status: 'ACTIVE', deletedAt: null },
      select: { id: true, currentVersionNumber: true },
      orderBy: { id: 'asc' },
    })
    expect(tx.knowledgeVersion.findMany).toHaveBeenCalledWith({
      where: {
        tenantId,
        OR: [
          { entryId: 'entry-b', versionNumber: 2 },
          { entryId: 'entry-a', versionNumber: 4 },
        ],
      },
      select: {
        id: true,
        entryId: true,
        versionNumber: true,
        title: true,
        body: true,
        confidence: true,
        origin: true,
        evidence: { select: { id: true }, orderBy: { id: 'asc' } },
      },
      orderBy: [{ confidence: 'desc' }, { id: 'asc' }],
      take: 12,
    })
    expect(result).toEqual([{
      entryId: 'entry-a',
      versionId: 'version-a4',
      versionNumber: 4,
      title: 'Rated input',
      body: 'The documented input is 12 kW.',
      confidence: 93,
      origin: 'AI_EXTRACTED',
      evidenceIds: ['evidence-b', 'evidence-a'],
      contentSha256: createHash('sha256')
        .update('Rated input\nThe documented input is 12 kW.')
        .digest('hex'),
    }])
  })

  it('fails closed without current Knowledge and does not issue an empty OR query', async () => {
    const tx = {
      knowledgeEntry: { findMany: vi.fn(async () => []) },
      knowledgeVersion: { findMany: vi.fn() },
    }
    const runTransaction: typeof withTenantTransaction = async (_context, callback) =>
      callback(tx as never)

    await expect(loadCurrentDigitalHumanKnowledge({
      tenantId,
      productId,
      requestId: 'request-one',
      runTransaction,
    })).rejects.toThrowError(expect.objectContaining<Partial<ContentAssetModuleOutputError>>({
      code: 'CONTENT_ASSET_OUTPUT_INCOMPLETE',
    }))
    expect(tx.knowledgeVersion.findMany).not.toHaveBeenCalled()
  })

  it('rejects a repository result that is not the entry current version', async () => {
    const tx = {
      knowledgeEntry: { findMany: vi.fn(async () => [{ id: 'entry-a', currentVersionNumber: 4 }]) },
      knowledgeVersion: { findMany: vi.fn(async () => [{
        id: 'version-a3', entryId: 'entry-a', versionNumber: 3, title: 'Old', body: 'Old body',
        confidence: 90, origin: 'MANUAL', evidence: [],
      }]) },
    }
    const runTransaction: typeof withTenantTransaction = async (_context, callback) =>
      callback(tx as never)

    await expect(loadCurrentDigitalHumanKnowledge({
      tenantId,
      productId,
      requestId: 'request-one',
      runTransaction,
    })).rejects.toMatchObject({ code: 'CONTENT_ASSET_OUTPUT_INVALID' })
  })
})
