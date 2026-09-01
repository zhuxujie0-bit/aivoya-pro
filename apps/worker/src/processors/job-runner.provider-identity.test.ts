import { describe, expect, it } from 'vitest'

import { fixedContentAssetGenerationProviderIdentity } from './job-runner.js'

const productId = '11111111-1111-4111-8111-111111111111'
const sourceFileId = '22222222-2222-4222-8222-222222222222'

describe('fixed content asset outer GenerationRecord provider identity', () => {
  it('records Aivo/storyboard for FACTORY_TOUR and preserves fixture identity for DIGITAL_HUMAN', () => {
    expect(fixedContentAssetGenerationProviderIdentity({
      request: { productId, sourceFileIds: [sourceFileId], generationType: 'FACTORY_TOUR' },
      truthLabel: 'PROVIDER_GENERATED',
    })).toEqual({
      providerKey: 'aivo-public-api',
      model: 'factory-tour-aivo-storyboard/1',
    })
    expect(fixedContentAssetGenerationProviderIdentity({
      request: { productId, sourceFileIds: [sourceFileId], generationType: 'DIGITAL_HUMAN' },
      truthLabel: 'OFFLINE_FIXTURE',
    })).toEqual({
      providerKey: 'local-offline-fixture',
      model: 'content-asset-fixed-generation-fixture/1',
    })
  })

  it('fails closed for a malformed or provider-labelled DIGITAL_HUMAN snapshot', () => {
    expect(() => fixedContentAssetGenerationProviderIdentity({})).toThrow('CONTENT_ASSET_GENERATION_SNAPSHOT_INVALID')
    expect(() => fixedContentAssetGenerationProviderIdentity({
      request: { productId, sourceFileIds: [sourceFileId], generationType: 'DIGITAL_HUMAN' },
      truthLabel: 'PROVIDER_GENERATED',
    })).toThrow('CONTENT_ASSET_GENERATION_SNAPSHOT_INVALID')
  })
})
