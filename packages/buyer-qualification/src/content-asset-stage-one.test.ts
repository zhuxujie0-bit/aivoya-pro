import { expect, test } from 'vitest'

import type { ContentAssetImageSource, ContentAssetVisionResponse } from '@aivoya/contracts'

const identityEvidenceId = `visual:${'a'.repeat(64)}`
const categoryEvidenceId = `visual:${'b'.repeat(64)}`
const interfaceEvidenceId = `visual:${'c'.repeat(64)}`

const sources: ContentAssetImageSource[] = [{
  sourceId: 'source-1',
  mimeType: 'image/png',
  sha256: 'd'.repeat(64),
  sizeBytes: 2048,
  width: 1600,
  height: 1200,
  privacyFlags: [],
}]

function block(
  evidenceBlockId: string,
  category: 'PRODUCT_IDENTITY' | 'PRODUCT_CATEGORY' | 'INTERFACE',
  content: string,
) {
  return {
    evidenceBlockId,
    sourceId: 'source-1',
    modality: 'VISUAL' as const,
    category,
    region: { x: 0.1, y: 0.1, width: 0.4, height: 0.4 },
    rawContent: content,
    normalizedContent: content,
    confidence: 0.9,
    publicUse: 'ALLOW' as const,
  }
}

const vision: ContentAssetVisionResponse = {
  schemaVersion: 'content-asset-vision/1',
  analyzerVersion: 'vision-fixture/1',
  promptVersion: 'content-asset-stage-one/1',
  evidenceBlocks: [
    block(identityEvidenceId, 'PRODUCT_IDENTITY', 'ANKER PRIME'),
    block(categoryEvidenceId, 'PRODUCT_CATEGORY', 'portable power device'),
    block(interfaceEvidenceId, 'INTERFACE', 'two visible USB-C ports'),
  ],
  productGroup: {
    groupId: 'product-group-1',
    sourceIds: ['source-1'],
    evidenceBlockIds: [identityEvidenceId, categoryEvidenceId, interfaceEvidenceId],
    confidence: 0.9,
  },
  productName: {
    state: 'OBSERVED',
    value: 'ANKER PRIME',
    evidenceBlockIds: [identityEvidenceId],
    confidence: 0.9,
  },
  category: {
    state: 'OBSERVED',
    value: 'portable power device',
    evidenceBlockIds: [categoryEvidenceId],
    confidence: 0.9,
  },
  visibleFeatures: [{
    state: 'OBSERVED',
    value: 'two visible USB-C ports',
    evidenceBlockIds: [interfaceEvidenceId],
    confidence: 0.9,
  }],
  sensitiveFindings: [],
  supplementSuggestions: ['SPECIFICATION_SHEET'],
  warnings: [],
}

test('derives LIGHT readiness without inventing specifications from image-only evidence', async () => {
  const { evaluateContentAssetStageOne } = await import('./content-asset-stage-one.js')

  const review = evaluateContentAssetStageOne({ sources, vision })

  expect(review.readiness).toMatchObject({
    level: 'LIGHT',
    status: 'REVIEW_REQUIRED',
  })
  expect(review.readiness.missingEvidence).toEqual([
    'PRODUCT_MANUAL',
    'SPECIFICATION_SHEET',
    'CERTIFICATION_DOCUMENT',
    'COMPANY_BROCHURE',
    'COMPANY_CONTACT',
  ])
  expect(review.productProfile.visibleFeatures).toEqual(vision.visibleFeatures)
  expect(JSON.stringify(review.productProfile)).not.toMatch(/capacity|wattage/i)
})

test('rejects a public fact whose evidence reference is absent from the bundle', async () => {
  const { evaluateContentAssetStageOne } = await import('./content-asset-stage-one.js')
  const invalidVision = structuredClone(vision)
  invalidVision.productName = {
    ...invalidVision.productName,
    evidenceBlockIds: [`visual:${'f'.repeat(64)}`],
  }

  expect(() => evaluateContentAssetStageOne({ sources, vision: invalidVision }))
    .toThrowError('CONTENT_ASSET_VISION_REFERENCE_INVALID')
})
