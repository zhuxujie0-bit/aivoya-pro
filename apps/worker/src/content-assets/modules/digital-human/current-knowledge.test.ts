import { createHash } from 'node:crypto'

import type { withTenantTransaction } from '@aivoya/database'
import { describe, expect, it, vi } from 'vitest'

import { ContentAssetModuleOutputError } from '../types.js'
import { loadFrozenDigitalHumanKnowledge } from './current-knowledge.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const productId = '22222222-2222-4222-8222-222222222222'

describe('loadFrozenDigitalHumanKnowledge', () => {
  it('loads the exact accepted Knowledge versions even after a newer current version exists', async () => {
    const tx = {
      knowledgeVersion: {
        findMany: vi.fn(async () => [{
          id: 'version-a3',
          entryId: 'entry-a',
          versionNumber: 3,
          title: 'Rated input',
          body: 'The documented input is 12 kW.',
          confidence: 93,
          origin: 'AI_EXTRACTED',
          evidence: [{ id: 'evidence-b' }, { id: 'evidence-a' }],
          entry: { productId, currentVersionNumber: 4 },
        }]),
      },
    }
    const runTransaction: typeof withTenantTransaction = async (_context, callback) =>
      callback(tx as never)

    const result = await loadFrozenDigitalHumanKnowledge({
      tenantId,
      productId,
      requestId: 'request-one',
      knowledgeVersionIds: ['version-a3'],
      evidenceIds: ['evidence-b', 'evidence-a'],
      runTransaction,
    })

    expect(tx.knowledgeVersion.findMany).toHaveBeenCalledWith({
      where: {
        tenantId,
        id: { in: ['version-a3'] },
        entry: { productId },
      },
      select: {
        id: true,
        entryId: true,
        versionNumber: true,
        title: true,
        body: true,
        confidence: true,
        origin: true,
        evidence: {
          where: { id: { in: ['evidence-b', 'evidence-a'] } },
          select: { id: true },
          orderBy: { id: 'asc' },
        },
        entry: { select: { productId: true } },
      },
    })
    expect(result).toEqual([{
      entryId: 'entry-a',
      versionId: 'version-a3',
      versionNumber: 3,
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

  it('fails closed without frozen Knowledge ids and never queries current entries', async () => {
    const tx = {
      knowledgeVersion: { findMany: vi.fn() },
    }
    const runTransaction: typeof withTenantTransaction = async (_context, callback) =>
      callback(tx as never)

    await expect(loadFrozenDigitalHumanKnowledge({
      tenantId,
      productId,
      requestId: 'request-one',
      knowledgeVersionIds: [],
      evidenceIds: [],
      runTransaction,
    })).rejects.toThrowError(expect.objectContaining<Partial<ContentAssetModuleOutputError>>({
      code: 'CONTENT_ASSET_OUTPUT_INCOMPLETE',
    }))
    expect(tx.knowledgeVersion.findMany).not.toHaveBeenCalled()
  })

  it('rejects a missing or cross-product frozen version', async () => {
    const tx = {
      knowledgeVersion: { findMany: vi.fn(async () => [{
        id: 'version-a3', entryId: 'entry-a', versionNumber: 3, title: 'Old', body: 'Old body',
        confidence: 90, origin: 'HUMAN_REVISED', evidence: [{ id: 'evidence-a' }],
        entry: { productId: 'different-product' },
      }]) },
    }
    const runTransaction: typeof withTenantTransaction = async (_context, callback) =>
      callback(tx as never)

    await expect(loadFrozenDigitalHumanKnowledge({
      tenantId,
      productId,
      requestId: 'request-one',
      knowledgeVersionIds: ['version-a3'],
      evidenceIds: ['evidence-a'],
      runTransaction,
    })).rejects.toMatchObject({ code: 'CONTENT_ASSET_OUTPUT_INVALID' })
  })
})
