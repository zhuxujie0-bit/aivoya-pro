import { describe, expect, test } from 'vitest'

import {
  contentAssetRegionalCopyInputSchema,
  contentAssetRegionalCopyModelResponseSchema,
  contentAssetRegionalCopySchema,
} from './content-asset-regional-copy.js'

const identityEvidenceId = `visual:${'a'.repeat(64)}`
const featureEvidenceId = `visual:${'b'.repeat(64)}`

function validInput(locale: 'zh-CN' | 'en-US' = 'zh-CN') {
  return {
    schemaVersion: 'content-asset-regional-copy-input/1',
    locale,
    profileReviewStatus: 'APPROVED',
    sourceProfileFingerprint: 'c'.repeat(64),
    regionProfileVersion: 'region-profile/1',
    companyVoiceVersion: 'company-voice/1',
    promptProfileVersion: 'regional-copy-prompt/1',
    modelProfileVersion: 'regional-copy-model/1',
    productProfile: {
      schemaVersion: 'content-asset-product-profile/1',
      productName: {
        state: 'OBSERVED',
        value: 'ANKER PRIME A2345',
        evidenceBlockIds: [identityEvidenceId],
        confidence: 0.98,
      },
      category: { state: 'UNKNOWN', reason: 'No reliable category label' },
      visibleFeatures: [{
        state: 'OBSERVED',
        value: 'two visible USB-C ports',
        evidenceBlockIds: [featureEvidenceId],
        confidence: 0.95,
      }],
      sensitiveFindings: [],
    },
    evidenceRefs: [
      { evidenceBlockId: identityEvidenceId, category: 'PRODUCT_IDENTITY', publicUse: 'ALLOW' },
      { evidenceBlockId: featureEvidenceId, category: 'INTERFACE', publicUse: 'ALLOW' },
    ],
    immutableFacts: [{
      factId: 'model-number',
      value: 'A2345',
      evidenceBlockIds: [identityEvidenceId],
    }],
  }
}

function validModelResponse() {
  return {
    title: {
      claimStrength: 'HARD',
      text: 'ANKER PRIME A2345',
      evidenceBlockIds: [identityEvidenceId],
    },
    summary: {
      claimStrength: 'SOFT',
      text: 'Built for a clear, confident product presentation.',
      evidenceBlockIds: [],
    },
    visibleFeatures: [{
      claimStrength: 'HARD',
      text: 'Two visible USB-C ports',
      evidenceBlockIds: [featureEvidenceId],
    }],
    disclaimer: {
      claimStrength: 'SOFT',
      text: 'Specifications require supporting product documentation.',
      evidenceBlockIds: [],
    },
    cta: {
      claimStrength: 'SOFT',
      text: 'Contact us for verified product details.',
      evidenceBlockIds: [],
    },
  }
}

describe('content asset regional copy contracts', () => {
  test('accepts only explicit zh-CN and en-US locale requests', () => {
    expect(contentAssetRegionalCopyInputSchema.safeParse(validInput('zh-CN')).success).toBe(true)
    expect(contentAssetRegionalCopyInputSchema.safeParse(validInput('en-US')).success).toBe(true)
    expect(contentAssetRegionalCopyInputSchema.safeParse({ ...validInput(), locale: 'en-GB' }).success).toBe(false)
  })

  test('rejects a hard claim without evidence while permitting evidence-free soft copy', () => {
    expect(contentAssetRegionalCopyModelResponseSchema.safeParse(validModelResponse()).success).toBe(true)
    expect(contentAssetRegionalCopyModelResponseSchema.safeParse({
      ...validModelResponse(),
      title: { claimStrength: 'HARD', text: 'ANKER PRIME A2345', evidenceBlockIds: [] },
    }).success).toBe(false)
  })

  test('closes profile and immutable fact references over declared evidence', () => {
    expect(contentAssetRegionalCopyInputSchema.safeParse({
      ...validInput(),
      immutableFacts: [{
        factId: 'model-number',
        value: 'A2345',
        evidenceBlockIds: [`visual:${'f'.repeat(64)}`],
      }],
    }).success).toBe(false)
  })

  test('does not allow a translation lineage field into a locale result', () => {
    const result = {
      schemaVersion: 'content-asset-regional-copy/1',
      locale: 'en-US',
      profileReviewStatus: 'APPROVED',
      inputFingerprint: 'd'.repeat(64),
      semanticOutputFingerprint: 'e'.repeat(64),
      sourceProfileFingerprint: 'c'.repeat(64),
      regionProfileVersion: 'region-profile/1',
      companyVoiceVersion: 'company-voice/1',
      promptProfileVersion: 'regional-copy-prompt/1',
      modelProfileVersion: 'regional-copy-model/1',
      immutableFacts: validInput().immutableFacts,
      ...validModelResponse(),
      translationOf: 'zh-CN',
    }

    expect(contentAssetRegionalCopySchema.safeParse(result).success).toBe(false)
  })
})
