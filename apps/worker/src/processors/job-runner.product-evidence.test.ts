import { describe, expect, it } from 'vitest'

import { persistedResult } from './job-runner.js'

describe('JobRunner product evidence result persistence', () => {
  it('keeps the immutable V2 hard-evidence snapshot on the readable job result', () => {
    const result = persistedResult({
      type: 'product.prepare-evidence.v2',
      payload: {
        productId: '11111111-1111-4111-8111-111111111111',
        productFileId: '22222222-2222-4222-8222-222222222222',
        sourceFileSha256: 'a'.repeat(64),
        businessOutcome: 'COMPLETE',
        profiles: ['METADATA', 'TABLE', 'TEXT'],
        blockCount: 1,
      },
      evidence: {
        schemaVersion: 'product-hard-evidence/1',
        tenantId: '33333333-3333-4333-8333-333333333333',
        productId: '11111111-1111-4111-8111-111111111111',
        productFileId: '22222222-2222-4222-8222-222222222222',
        parseJobId: '44444444-4444-4444-8444-444444444444',
        sourceFileSha256: 'a'.repeat(64),
        profiles: ['METADATA', 'TABLE', 'TEXT'],
        profileVersions: { TEXT: 'native-extractor/1' },
        blocks: [],
        businessOutcome: 'COMPLETE',
        fingerprint: 'b'.repeat(64),
      },
    })

    expect(result).toMatchObject({
      businessOutcome: 'COMPLETE',
      schemaVersion: 'product-hard-evidence/1',
      tenantId: '33333333-3333-4333-8333-333333333333',
      blocks: [],
      fingerprint: 'b'.repeat(64),
    })
  })
})
