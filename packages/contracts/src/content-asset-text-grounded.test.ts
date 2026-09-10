import { describe, expect, it } from 'vitest'

import {
  contentAssetRegionalCopyInputSchema,
  contentAssetTextGroundedReviewSchema,
  contentAssetWorkflowRequestSchema,
} from './index.js'

const productId = '11111111-1111-4111-8111-111111111111'
const versionId = '22222222-2222-4222-8222-222222222222'
const entryId = '33333333-3333-4333-8333-333333333333'
const evidenceId = '44444444-4444-4444-8444-444444444444'
const fingerprint = 'a'.repeat(64)
const textEvidenceId = `text:${'b'.repeat(64)}`

function review() {
  return {
    schemaVersion: 'content-asset-text-grounded-review/1',
    inputFingerprint: fingerprint,
    semanticOutputFingerprint: fingerprint,
    evidenceBundle: {
      schemaVersion: 'content-asset-text-evidence/1',
      sources: [{
        sourceId: `knowledge:${versionId}`,
        sourceType: 'KNOWLEDGE_VERSION',
        knowledgeVersionId: versionId,
        entryId,
        versionNumber: 2,
        dimension: 'FACTS',
        title: '产品型号',
        contentSha256: 'c'.repeat(64),
        confidence: 99,
        origin: 'AI_EXTRACTED',
        evidenceIds: [evidenceId],
      }],
      evidenceBlocks: [{
        evidenceBlockId: textEvidenceId,
        sourceId: `knowledge:${versionId}`,
        modality: 'TEXT',
        category: 'GROUNDED_FACT',
        rawContent: '产品型号为 BX-240。',
        normalizedContent: '产品型号为 BX-240。',
        confidence: 0.99,
        publicUse: 'ALLOW',
      }],
      warnings: [],
    },
    productProfile: {
      schemaVersion: 'content-asset-text-product-profile/1',
      productName: { state: 'UNKNOWN', reason: 'Canonical product name is not evidence-backed.' },
      category: { state: 'UNKNOWN', reason: 'No grounded category fact.' },
      groundedFacts: [{
        state: 'OBSERVED',
        value: '产品型号：产品型号为 BX-240。',
        evidenceBlockIds: [textEvidenceId],
        confidence: 0.99,
      }],
      sensitiveFindings: [],
    },
    readiness: {
      schemaVersion: 'content-asset-readiness/1',
      level: 'LIGHT',
      status: 'REVIEW_REQUIRED',
      missingEvidence: ['PACKAGING_PHOTO'],
      supplementSuggestions: ['PACKAGING_PHOTO'],
    },
  }
}

describe('TEXT_GROUNDED content asset contracts', () => {
  it('allows zero image references only when the workflow mode is explicit', () => {
    expect(contentAssetWorkflowRequestSchema.safeParse({
      inputMode: 'TEXT_GROUNDED', sourceUploadIds: [],
    }).success).toBe(true)
    expect(contentAssetWorkflowRequestSchema.safeParse({
      inputMode: 'VISUAL_REFERENCE', sourceUploadIds: [],
    }).success).toBe(false)
    expect(contentAssetWorkflowRequestSchema.safeParse({
      sourceUploadIds: [],
    }).success).toBe(false)
  })

  it('accepts frozen Knowledge provenance without pretending it is visual evidence', () => {
    expect(contentAssetTextGroundedReviewSchema.parse(review()).evidenceBundle.sources[0])
      .toMatchObject({ sourceType: 'KNOWLEDGE_VERSION', knowledgeVersionId: versionId })
    expect(contentAssetTextGroundedReviewSchema.safeParse({
      ...review(),
      evidenceBundle: {
        ...review().evidenceBundle,
        evidenceBlocks: [{ ...review().evidenceBundle.evidenceBlocks[0], modality: 'VISUAL' }],
      },
    }).success).toBe(false)
    expect(contentAssetTextGroundedReviewSchema.safeParse({
      ...review(),
      evidenceBundle: {
        ...review().evidenceBundle,
        sources: [{ ...review().evidenceBundle.sources[0], productId }],
      },
    }).success).toBe(false)
  })

  it('requires the text input mode and text profile to agree explicitly', () => {
    const textProfile = review().productProfile
    const textEvidence = review().evidenceBundle.evidenceBlocks[0]
    const base = {
      schemaVersion: 'content-asset-regional-copy-input/1',
      locale: 'en-US',
      profileReviewStatus: 'PENDING_REVIEW',
      sourceProfileFingerprint: fingerprint,
      regionProfileVersion: 'region/1',
      promptProfileVersion: 'copy-prompt/1',
      modelProfileVersion: 'copy-model/1',
      productProfile: textProfile,
      evidenceRefs: [{
        evidenceBlockId: textEvidence.evidenceBlockId,
        category: textEvidence.category,
        publicUse: textEvidence.publicUse,
      }],
      immutableFacts: [{
        factId: 'frozen-fact-1',
        value: textProfile.groundedFacts[0].value,
        evidenceBlockIds: textProfile.groundedFacts[0].evidenceBlockIds,
      }],
    }

    expect(contentAssetRegionalCopyInputSchema.safeParse({ ...base, inputMode: 'TEXT_GROUNDED' }).success).toBe(true)
    expect(contentAssetRegionalCopyInputSchema.safeParse(base).success).toBe(false)
    expect(contentAssetRegionalCopyInputSchema.safeParse({ ...base, inputMode: 'VISUAL_REFERENCE' }).success).toBe(false)
  })
})
