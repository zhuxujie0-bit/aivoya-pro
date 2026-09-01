import { describe, expect, it } from 'vitest'

import { fixedContentAssetGenerationProviderIdentity } from './job-runner.js'

const productId = '11111111-1111-4111-8111-111111111111'
const sourceFileId = '22222222-2222-4222-8222-222222222222'

function snapshot(
  generationType: 'FACTORY_TOUR' | 'DIGITAL_HUMAN',
  truthLabel: 'PROVIDER_GENERATED' | 'UNVERIFIED',
) {
  return {
    schemaVersion: 'content-asset-generation-request/1',
    request: { productId, sourceFileIds: [sourceFileId], generationType },
    sourceFiles: [{
      id: sourceFileId,
      uploadId: '33333333-3333-4333-8333-333333333333',
      objectKey: 'products/source.png', originalName: 'source.png',
      mimeType: 'image/png', size: '1024', sha256: 'a'.repeat(64), kind: 'IMAGE',
    }],
    knowledgeVersionIds: ['44444444-4444-4444-8444-444444444444'],
    evidenceIds: ['55555555-5555-4555-8555-555555555555'],
    truthLabel,
  }
}

describe('fixed content asset outer GenerationRecord provider identity', () => {
  it('records the distinct live provider identity for both fixed-generation routes', () => {
    expect(fixedContentAssetGenerationProviderIdentity(
      snapshot('FACTORY_TOUR', 'PROVIDER_GENERATED'),
    )).toEqual({
      providerKey: 'aivo-public-api',
      model: 'factory-tour-aivo-storyboard/1',
    })
    expect(fixedContentAssetGenerationProviderIdentity(
      snapshot('DIGITAL_HUMAN', 'UNVERIFIED'),
    )).toEqual({
      providerKey: 'heygen',
      model: 'heygen-v3',
    })
  })

  it('fails closed for a malformed or provider-labelled DIGITAL_HUMAN snapshot', () => {
    expect(() => fixedContentAssetGenerationProviderIdentity({})).toThrow('CONTENT_ASSET_GENERATION_SNAPSHOT_INVALID')
    expect(() => fixedContentAssetGenerationProviderIdentity(
      snapshot('DIGITAL_HUMAN', 'PROVIDER_GENERATED'),
    )).toThrow('CONTENT_ASSET_GENERATION_SNAPSHOT_INVALID')
  })
})
