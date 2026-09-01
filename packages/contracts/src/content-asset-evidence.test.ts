import { describe, expect, test } from 'vitest'

import * as contracts from './index.js'

const evidenceId = `visual:${'b'.repeat(64)}`
const sourceSha256 = 'a'.repeat(64)
const fingerprint = 'c'.repeat(64)

function validReview() {
  return {
    schemaVersion: 'content-asset-stage-one/1',
    inputFingerprint: fingerprint,
    semanticOutputFingerprint: fingerprint,
    evidenceBundle: {
      schemaVersion: 'content-asset-evidence/1',
      sources: [{
        sourceId: 'source-1',
        mimeType: 'image/jpeg',
        sha256: sourceSha256,
        sizeBytes: 1024,
        width: 4032,
        height: 3024,
        privacyFlags: [],
      }],
      evidenceBlocks: [{
        evidenceBlockId: evidenceId,
        sourceId: 'source-1',
        modality: 'VISUAL',
        category: 'PRODUCT_CATEGORY',
        region: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
        rawContent: 'portable power device',
        normalizedContent: 'portable power device',
        confidence: 0.9,
        publicUse: 'ALLOW',
      }],
      productGroup: {
        groupId: 'product-group-1',
        sourceIds: ['source-1'],
        evidenceBlockIds: [evidenceId],
        confidence: 0.9,
      },
      warnings: [],
    },
    productProfile: {
      schemaVersion: 'content-asset-product-profile/1',
      productName: { state: 'UNKNOWN', reason: 'No readable product name' },
      category: {
        state: 'OBSERVED',
        value: 'portable power device',
        evidenceBlockIds: [evidenceId],
        confidence: 0.9,
      },
      visibleFeatures: [],
      sensitiveFindings: [],
    },
    readiness: {
      schemaVersion: 'content-asset-readiness/1',
      level: 'LIGHT',
      status: 'REVIEW_REQUIRED',
      missingEvidence: ['SPECIFICATION_SHEET'],
      supplementSuggestions: ['SPECIFICATION_SHEET'],
    },
  }
}

function stageOneSchema() {
  return (contracts as Record<string, unknown>).contentAssetStageOneReviewSchema as {
    parse(value: unknown): ReturnType<typeof validReview>
    safeParse(value: unknown): { success: boolean }
  }
}

function visionSchema() {
  return (contracts as Record<string, unknown>).contentAssetVisionResponseSchema as {
    safeParse(value: unknown): { success: boolean }
  }
}

describe('content asset stage-one contracts', () => {
  test('accepts a review that closes over more than eight image sources', () => {
    const review = validReview()
    const sources = Array.from({ length: 9 }, (_, index) => ({
      ...review.evidenceBundle.sources[0]!,
      sourceId: `source-${index + 1}`,
      sha256: (index + 1).toString(16).repeat(64),
    }))
    review.evidenceBundle.sources = sources
    review.evidenceBundle.productGroup.sourceIds = sources.map(({ sourceId }) => sourceId)

    expect(stageOneSchema().safeParse(review).success).toBe(true)
  })

  test('keeps unknown identity distinct from a negative claim', () => {
    const parsed = stageOneSchema().parse(validReview())

    expect(parsed.productProfile.productName).toEqual({
      state: 'UNKNOWN',
      reason: 'No readable product name',
    })
  })

  test('rejects a product fact that does not close over bundle evidence', () => {
    const review = validReview()
    review.productProfile.category = {
      ...review.productProfile.category,
      evidenceBlockIds: [`visual:${'d'.repeat(64)}`],
    }

    expect(stageOneSchema().safeParse(review).success).toBe(false)
  })

  test('rejects a normalized region that extends outside its source image', () => {
    const review = validReview()
    review.evidenceBundle.evidenceBlocks[0]!.region = {
      x: 0.8,
      y: 0.1,
      width: 0.3,
      height: 0.5,
    }

    expect(stageOneSchema().safeParse(review).success).toBe(false)
  })

  test('keeps provider prompts and payloads outside the normalized vision contract', () => {
    const review = validReview()
    const response = {
      schemaVersion: 'content-asset-vision/1',
      analyzerVersion: 'deepseek-v4-flash-vision-exp',
      promptVersion: 'content-asset-stage-one/1',
      evidenceBlocks: review.evidenceBundle.evidenceBlocks,
      productGroup: review.evidenceBundle.productGroup,
      productName: review.productProfile.productName,
      category: review.productProfile.category,
      visibleFeatures: review.productProfile.visibleFeatures,
      sensitiveFindings: review.productProfile.sensitiveFindings,
      supplementSuggestions: review.readiness.supplementSuggestions,
      warnings: [],
    }

    expect(visionSchema().safeParse(response).success).toBe(true)
    expect(visionSchema().safeParse({
      ...response,
      prompt: 'must never enter the normalized contract',
    }).success).toBe(false)
  })
})
