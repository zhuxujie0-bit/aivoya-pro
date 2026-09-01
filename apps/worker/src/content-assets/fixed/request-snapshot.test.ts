import { describe, expect, it } from 'vitest'

import { FixedGenerationSnapshotError, parseFixedGenerationRequestSnapshot } from './request-snapshot.js'

const productId = '55555555-5555-4555-8555-555555555555'

describe('parseFixedGenerationRequestSnapshot', () => {
  it('parses the snapshot frozen by ProductionContentAssetWorkflow.createFixedGenerationJob', () => {
    const parsed = parseFixedGenerationRequestSnapshot({
      schemaVersion: 'content-asset-generation-request/1',
      request: { productId, sourceFileIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'], generationType: 'FACTORY_TOUR' },
      sourceFiles: [{
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        uploadId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        objectKey: 'products/image.png', originalName: 'image.png',
        mimeType: 'image/png', size: '1024', sha256: 'a'.repeat(64), kind: 'IMAGE',
      }],
      knowledgeVersionIds: ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'],
      evidenceIds: ['dddddddd-dddd-4ddd-8ddd-dddddddddddd'],
      truthLabel: 'PROVIDER_GENERATED',
    })

    expect(parsed).toMatchObject({
      productId, generationType: 'FACTORY_TOUR', truthLabel: 'PROVIDER_GENERATED',
      sourceFileIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
      knowledgeVersionIds: ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'],
      evidenceIds: ['dddddddd-dddd-4ddd-8ddd-dddddddddddd'],
    })
  })

  it('rejects a generationType outside FACTORY_TOUR/DIGITAL_HUMAN', () => {
    expect(() => parseFixedGenerationRequestSnapshot({
      request: { productId, generationType: 'POSTER' },
      truthLabel: 'OFFLINE_FIXTURE',
    })).toThrow(FixedGenerationSnapshotError)
  })

  it('rejects a truthLabel outside the canonical provenance vocabulary (never trusts a LIVE label)', () => {
    expect(() => parseFixedGenerationRequestSnapshot({
      request: { productId, generationType: 'DIGITAL_HUMAN' },
      truthLabel: 'LIVE',
    })).toThrow(FixedGenerationSnapshotError)
  })

  it('accepts only UNVERIFIED for DIGITAL_HUMAN and rejects the retired fixture path', () => {
    const base = {
      schemaVersion: 'content-asset-generation-request/1',
      request: {
        productId,
        sourceFileIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
        generationType: 'DIGITAL_HUMAN',
      },
      sourceFiles: [{
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        uploadId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        objectKey: 'products/manual.pdf', originalName: 'manual.pdf',
        mimeType: 'application/pdf', size: '1024', sha256: 'a'.repeat(64), kind: 'DOCUMENT',
      }],
      knowledgeVersionIds: ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'],
      evidenceIds: ['dddddddd-dddd-4ddd-8ddd-dddddddddddd'],
    }

    expect(parseFixedGenerationRequestSnapshot({ ...base, truthLabel: 'UNVERIFIED' }))
      .toMatchObject({ generationType: 'DIGITAL_HUMAN', truthLabel: 'UNVERIFIED' })
    expect(() => parseFixedGenerationRequestSnapshot({ ...base, truthLabel: 'OFFLINE_FIXTURE' }))
      .toThrow(FixedGenerationSnapshotError)
  })

  it('accepts every frozen AUTO DIGITAL_HUMAN source up to the internal 128-file bound', () => {
    const sourceFiles = Array.from({ length: 3 }, (_, index) => ({
      id: `${index + 1}0000000-0000-4000-8000-000000000001`,
      uploadId: `${index + 4}0000000-0000-4000-8000-000000000001`,
      objectKey: `products/source-${index + 1}.pdf`,
      originalName: `source-${index + 1}.pdf`,
      mimeType: 'application/pdf',
      size: '1024',
      sha256: String(index + 1).repeat(64),
      kind: 'DOCUMENT',
    }))
    const sourceFileIds = sourceFiles.map(({ id }) => id)

    expect(parseFixedGenerationRequestSnapshot({
      schemaVersion: 'content-asset-generation-request/1',
      request: { productId, sourceFileIds, generationType: 'DIGITAL_HUMAN' },
      sourceFiles,
      knowledgeVersionIds: ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'],
      evidenceIds: ['dddddddd-dddd-4ddd-8ddd-dddddddddddd'],
      truthLabel: 'UNVERIFIED',
    }).sourceFileIds).toEqual(sourceFileIds)
  })

  it('rejects a malformed snapshot shape', () => {
    expect(() => parseFixedGenerationRequestSnapshot(null)).toThrow(FixedGenerationSnapshotError)
    expect(() => parseFixedGenerationRequestSnapshot({})).toThrow(FixedGenerationSnapshotError)
    expect(() => parseFixedGenerationRequestSnapshot({ request: 'not-an-object' })).toThrow(FixedGenerationSnapshotError)
  })
})
