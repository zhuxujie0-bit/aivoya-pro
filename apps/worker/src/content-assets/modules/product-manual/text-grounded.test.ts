import { describe, expect, it } from 'vitest'

import { buildTextGroundedReview, buildTextGroundedImagePrompt } from './text-grounded.js'

const productId = '11111111-1111-4111-8111-111111111111'
const versionId = '22222222-2222-4222-8222-222222222222'
const evidenceId = '33333333-3333-4333-8333-333333333333'

describe('product manual text grounding', () => {
  it('derives facts and provenance from frozen Knowledge without visual fields', () => {
    const review = buildTextGroundedReview({
      inputFingerprint: 'a'.repeat(64),
      productId,
      knowledge: [{
        entryId: '44444444-4444-4444-8444-444444444444',
        versionId,
        versionNumber: 1,
        dimension: 'FACTS',
        title: '产品型号',
        body: '产品型号为 BX-240。',
        confidence: 99,
        origin: 'AI_EXTRACTED',
        evidenceIds: [evidenceId],
        contentSha256: 'b'.repeat(64),
      }],
    })

    expect(review.schemaVersion).toBe('content-asset-text-grounded-review/1')
    expect(review.evidenceBundle.sources[0]).toMatchObject({
      knowledgeVersionId: versionId,
      evidenceIds: [evidenceId],
    })
    expect(review.evidenceBundle.evidenceBlocks[0]).toMatchObject({
      modality: 'TEXT', category: 'GROUNDED_FACT', rawContent: '产品型号为 BX-240。',
    })
    expect(review.productProfile.groundedFacts[0]).toMatchObject({
      value: '产品型号：产品型号为 BX-240。',
    })
    expect(JSON.stringify(review)).not.toContain('VISUAL')
  })

  it('builds a conceptual prompt from frozen facts and forbids unsupported claims', () => {
    const review = buildTextGroundedReview({
      inputFingerprint: 'a'.repeat(64), productId,
      knowledge: [{
        entryId: '44444444-4444-4444-8444-444444444444', versionId, versionNumber: 1,
        dimension: 'FACTS', title: '导体材质', body: '导体材质为 T2 铜。', confidence: 99,
        origin: 'AI_EXTRACTED', evidenceIds: [evidenceId], contentSha256: 'b'.repeat(64),
      }],
    })
    const prompt = buildTextGroundedImagePrompt(review)

    expect(prompt).toContain('导体材质为 T2 铜')
    expect(prompt).toContain('conceptual')
    expect(prompt).toContain('Do not invent logos, specifications, certifications')
    expect(prompt).not.toContain('reference images')
  })
})
