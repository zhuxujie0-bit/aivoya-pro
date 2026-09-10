import { describe, expect, it } from 'vitest'

import type { ContentAssetRegionalCopy, ContentAssetWorkflowArtifact } from '@aivoya/contracts'

import { composeContentAssetBrochureSpec } from './brochure-spec.js'

const sha = (letter: string) => letter.repeat(64)
const ev = (letter: string) => `visual:${letter.repeat(64)}`

function artifact(id: string, letter: string): ContentAssetWorkflowArtifact {
  return {
    artifactId: id,
    jobId: 'job-1',
    artifactKey: `input-image:${id}`,
    kind: 'INPUT_IMAGE',
    locale: null,
    checkpointStep: null,
    schemaVersion: 'content-asset-input-image/1',
    artifactVersion: '1',
    contentFingerprint: sha(letter),
    sha256: sha(letter),
    filename: `input-${letter}.png`,
    mimeType: 'image/png',
    byteSize: '3',
    storageProvider: 'memory',
    objectKey: `input/${id}`,
    uploadId: id,
    provenance: {
      providerId: null, modelId: null, modelVersion: null, profileVersion: null,
      templateVersion: null, promptFingerprint: null,
    },
    sources: [],
    createdAt: '2026-08-24T00:00:00.000Z',
  }
}

function feature(letter: string, text: string) {
  return { claimStrength: 'HARD' as const, text, evidenceBlockIds: [ev(letter)] }
}

function copyFixture(overrides: Partial<ContentAssetRegionalCopy> = {}): ContentAssetRegionalCopy {
  return {
    schemaVersion: 'content-asset-regional-copy/1',
    locale: 'zh-CN',
    profileReviewStatus: 'APPROVED',
    inputFingerprint: sha('9'),
    semanticOutputFingerprint: sha('8'),
    sourceProfileFingerprint: sha('1'),
    regionProfileVersion: 'region/1',
    promptProfileVersion: 'prompt/1',
    modelProfileVersion: 'model/1',
    immutableFacts: [],
    title: { claimStrength: 'HARD', text: 'Fixture Product', evidenceBlockIds: [ev('a')] },
    summary: { claimStrength: 'SOFT', text: 'Visible facts only.', evidenceBlockIds: [] },
    visibleFeatures: [],
    disclaimer: { claimStrength: 'SOFT', text: 'Image evidence only.', evidenceBlockIds: [] },
    cta: { claimStrength: 'SOFT', text: 'Contact us.', evidenceBlockIds: [] },
    ...overrides,
  }
}

const generatedImage = artifact('generated', 'g')
const uploadedFallback = artifact('upload-0', '0')

describe('composeContentAssetBrochureSpec', () => {
  it('produces exactly three pages when there is no additional evidence — never pads', () => {
    const spec = composeContentAssetBrochureSpec({
      copy: copyFixture(),
      generatedImage,
      uploadedFallback,
      additionalImages: [],
    })
    expect(spec.pages.map(({ kind }) => kind)).toEqual(['COVER', 'VISIBLE_FEATURES', 'EVIDENCE_BOUNDARY'])
    expect(spec.pageCoverage).toEqual({
      additionalImagesObserved: 0, additionalImagesShown: 0, visibleFeaturesObserved: 0, visibleFeaturesShown: 0,
    })
    // No truncation happened, so no coverage note is appended — a short manual must not be made to
    // look like a failure when it genuinely ran out of material.
    const evidencePage = spec.pages.find(({ kind }) => kind === 'EVIDENCE_BOUNDARY')!
    expect(evidencePage.blocks).toHaveLength(1)
  })

  it('adds a PRODUCT_OVERVIEW gallery page only when there are additional real photos', () => {
    const extra = [artifact('upload-1', '1'), artifact('upload-2', '2')]
    const spec = composeContentAssetBrochureSpec({
      copy: copyFixture(),
      generatedImage,
      uploadedFallback,
      additionalImages: extra,
    })
    expect(spec.pages.map(({ kind }) => kind))
      .toEqual(['COVER', 'PRODUCT_OVERVIEW', 'VISIBLE_FEATURES', 'EVIDENCE_BOUNDARY'])
    const overview = spec.pages.find(({ kind }) => kind === 'PRODUCT_OVERVIEW')!
    expect(overview.imageSlots).toHaveLength(2)
    expect(overview.imageSlots.map((slot) => slot.candidates)).toEqual([
      [{ role: 'UPLOADED', assetId: 'upload-1', sha256: sha('1') }],
      [{ role: 'UPLOADED', assetId: 'upload-2', sha256: sha('2') }],
    ])
    expect(spec.pageCoverage.additionalImagesObserved).toBe(2)
    expect(spec.pageCoverage.additionalImagesShown).toBe(2)
  })

  it('adds an ADDITIONAL_FEATURES page only when evidence-backed features overflow one page', () => {
    const spec = composeContentAssetBrochureSpec({
      copy: copyFixture({
        visibleFeatures: [
          feature('a', 'f1'), feature('b', 'f2'), feature('c', 'f3'), feature('d', 'f4'), feature('e', 'f5'),
        ],
      }),
      generatedImage,
      uploadedFallback,
      additionalImages: [],
    })
    expect(spec.pages.map(({ kind }) => kind))
      .toEqual(['COVER', 'VISIBLE_FEATURES', 'ADDITIONAL_FEATURES', 'EVIDENCE_BOUNDARY'])
    const first = spec.pages.find(({ kind }) => kind === 'VISIBLE_FEATURES')!
    const second = spec.pages.find(({ kind }) => kind === 'ADDITIONAL_FEATURES')!
    expect(first.blocks.filter((b) => b.type === 'FEATURE')).toHaveLength(4)
    expect(second.blocks.filter((b) => b.type === 'FEATURE')).toHaveLength(1)
    expect(spec.pageCoverage).toMatchObject({ visibleFeaturesObserved: 5, visibleFeaturesShown: 5 })
  })

  it('reaches five pages when both dimensions of evidence are rich, capping and reporting the rest honestly', () => {
    const extra = [
      artifact('upload-1', '1'), artifact('upload-2', '2'), artifact('upload-3', '3'),
      artifact('upload-4', '4'), artifact('upload-5', '5'),
    ]
    const manyFeatures = Array.from({ length: 11 }, (_, index) => feature(String.fromCharCode(97 + index), `f${index + 1}`))
    const spec = composeContentAssetBrochureSpec({
      copy: copyFixture({ visibleFeatures: manyFeatures }),
      generatedImage,
      uploadedFallback,
      additionalImages: extra,
    })
    expect(spec.pages).toHaveLength(5)
    expect(spec.pages.map(({ kind }) => kind)).toEqual([
      'COVER', 'PRODUCT_OVERVIEW', 'VISIBLE_FEATURES', 'ADDITIONAL_FEATURES', 'EVIDENCE_BOUNDARY',
    ])
    // Real ceilings: 4 photo slots per gallery page, 8 features across two feature pages — even
    // though 5 photos and 11 features were observed.
    expect(spec.pageCoverage).toEqual({
      additionalImagesObserved: 5, additionalImagesShown: 4,
      visibleFeaturesObserved: 11, visibleFeaturesShown: 8,
    })
    // Truncation happened on both dimensions, so the evidence boundary page must say so — visible
    // to a reader, not just to a machine reading pageCoverage.
    const evidencePage = spec.pages.find(({ kind }) => kind === 'EVIDENCE_BOUNDARY')!
    const note = evidencePage.blocks.find((b) => b.blockId === 'evidence-coverage-note')
    expect(note).toBeDefined()
    expect(note!.text).toContain('4')
    expect(note!.text).toContain('5')
    expect(note!.text).toContain('8')
    expect(note!.text).toContain('11')
  })

  it('never fabricates evidence: every FEATURE block on ADDITIONAL_FEATURES still cites real evidence', () => {
    const spec = composeContentAssetBrochureSpec({
      copy: copyFixture({ visibleFeatures: [feature('a', 'f1'), feature('b', 'f2'), feature('c', 'f3'), feature('d', 'f4'), feature('e', 'f5')] }),
      generatedImage,
      uploadedFallback,
      additionalImages: [],
    })
    const second = spec.pages.find(({ kind }) => kind === 'ADDITIONAL_FEATURES')!
    for (const block of second.blocks) {
      expect(block.claimStrength).toBe('HARD')
      expect(block.evidenceBlockIds.length).toBeGreaterThan(0)
    }
  })

  it('uses generated-only slots and labels the visual as conceptual for TEXT_GROUNDED', () => {
    const spec = composeContentAssetBrochureSpec({
      inputMode: 'TEXT_GROUNDED',
      copy: copyFixture({
        inputMode: 'TEXT_GROUNDED',
        visibleFeatures: [],
        groundedFacts: [feature('a', '产品型号为 BX-240。')],
      }),
      generatedImage,
      additionalImages: [],
    })

    expect(spec.pages.flatMap(({ imageSlots }) => imageSlots)
      .every(({ candidates }) => candidates.every(({ role }) => role === 'GENERATED'))).toBe(true)
    expect(spec.pages.find(({ kind }) => kind === 'COVER')?.blocks)
      .toContainEqual(expect.objectContaining({ blockId: 'conceptual-visual-label' }))
    expect(spec.pages.find(({ kind }) => kind === 'VISIBLE_FEATURES')?.heading).toBe('产品事实')
  })
})
