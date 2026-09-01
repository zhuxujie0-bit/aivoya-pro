import { describe, expect, it } from 'vitest'

import { FixedGenerationSnapshotError, parseFixedGenerationRequestSnapshot } from './request-snapshot.js'

const productId = '55555555-5555-4555-8555-555555555555'

describe('parseFixedGenerationRequestSnapshot', () => {
  it('parses the snapshot frozen by ProductionContentAssetWorkflow.createFixedGenerationJob', () => {
    const parsed = parseFixedGenerationRequestSnapshot({
      schemaVersion: 'content-asset-generation-request/1',
      request: { productId, sourceFileIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'], generationType: 'FACTORY_TOUR' },
      sourceFiles: [],
      knowledgeVersionIds: ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'],
      evidenceIds: [],
      truthLabel: 'OFFLINE_FIXTURE',
    })

    expect(parsed).toEqual({ productId, generationType: 'FACTORY_TOUR', truthLabel: 'OFFLINE_FIXTURE' })
  })

  it('rejects a generationType outside FACTORY_TOUR/DIGITAL_HUMAN', () => {
    expect(() => parseFixedGenerationRequestSnapshot({
      request: { productId, generationType: 'POSTER' },
      truthLabel: 'OFFLINE_FIXTURE',
    })).toThrow(FixedGenerationSnapshotError)
  })

  it('rejects a truthLabel that is not OFFLINE_FIXTURE/MOCK (never trusts a LIVE label)', () => {
    expect(() => parseFixedGenerationRequestSnapshot({
      request: { productId, generationType: 'DIGITAL_HUMAN' },
      truthLabel: 'LIVE',
    })).toThrow(FixedGenerationSnapshotError)
  })

  it('rejects a malformed snapshot shape', () => {
    expect(() => parseFixedGenerationRequestSnapshot(null)).toThrow(FixedGenerationSnapshotError)
    expect(() => parseFixedGenerationRequestSnapshot({})).toThrow(FixedGenerationSnapshotError)
    expect(() => parseFixedGenerationRequestSnapshot({ request: 'not-an-object' })).toThrow(FixedGenerationSnapshotError)
  })
})
