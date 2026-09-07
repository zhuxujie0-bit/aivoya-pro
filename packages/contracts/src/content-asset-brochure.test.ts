import { describe, expect, it } from 'vitest'

import {
  CONTENT_ASSET_BROCHURE_MANIFEST_SCHEMA_VERSION,
  CONTENT_ASSET_BROCHURE_PAIR_SCHEMA_VERSION,
  CONTENT_ASSET_BROCHURE_SPEC_SCHEMA_VERSION,
  CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION,
  computeContentAssetBrochureSpecFingerprint,
  contentAssetBrochureManifestSchema,
  contentAssetBrochurePairSchema,
  contentAssetBrochureSpecSchema,
  validateContentAssetBrochurePair,
  type ContentAssetBrochureSpec,
} from './content-asset-brochure.js'
import type { ContentAssetRegionalCopy } from './content-asset-regional-copy.js'

const sha = (letter: string) => letter.repeat(64)
const ev = (letter: string) => `visual:${letter.repeat(64)}`

const EVIDENCE_A = ev('a')
const EVIDENCE_B = ev('b')
const SOURCE_PROFILE_FINGERPRINT = sha('1')

const IMMUTABLE_FACTS = [
  { factId: 'ports', value: '2x USB-C', evidenceBlockIds: [EVIDENCE_A] },
  { factId: 'capacity', value: '20000mAh', evidenceBlockIds: [EVIDENCE_A, EVIDENCE_B] },
]

function specWithoutFingerprint(locale: 'zh-CN' | 'en-US', overrides: Record<string, unknown> = {}) {
  const zh = locale === 'zh-CN'
  return {
    schemaVersion: CONTENT_ASSET_BROCHURE_SPEC_SCHEMA_VERSION,
    templateVersion: CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION,
    level: 'LIGHT',
    locale,
    sourceProfileFingerprint: SOURCE_PROFILE_FINGERPRINT,
    regionalCopyFingerprint: sha(zh ? '2' : '3'),
    imageFingerprints: [sha('c'), sha('d')],
    immutableFacts: IMMUTABLE_FACTS,
    pages: [
      {
        pageId: 'page-cover',
        kind: 'COVER',
        heading: zh ? '便携储能电源' : 'Portable power station',
        blocks: [
          {
            blockId: 'cover-title',
            type: 'HEADING',
            claimStrength: 'HARD',
            text: zh ? '20000mAh 双 USB-C 便携电源' : '20000mAh dual USB-C portable power',
            evidenceBlockIds: [EVIDENCE_A],
          },
          {
            blockId: 'cover-cta',
            type: 'CTA',
            claimStrength: 'SOFT',
            text: zh ? '联系获取报价' : 'Contact us for a quote',
            evidenceBlockIds: [],
          },
        ],
        imageSlots: [
          {
            slotId: 'slot-hero',
            altText: zh ? '产品主视图' : 'Hero product view',
            candidates: [
              { role: 'GENERATED', assetId: 'gen-hero', sha256: sha('c') },
              { role: 'UPLOADED', assetId: 'upl-hero', sha256: sha('d') },
            ],
          },
        ],
      },
      {
        pageId: 'page-overview',
        kind: 'PRODUCT_OVERVIEW',
        heading: zh ? '多角度视图' : 'Multi-view overview',
        blocks: [
          {
            blockId: 'overview-lead',
            type: 'PARAGRAPH',
            claimStrength: 'SOFT',
            text: zh ? '以下为产品各角度视图。' : 'The product is shown from multiple angles.',
            evidenceBlockIds: [],
          },
        ],
        imageSlots: [
          {
            slotId: 'slot-side',
            altText: zh ? '侧视图' : 'Side view',
            candidates: [{ role: 'UPLOADED', assetId: 'upl-side', sha256: sha('d') }],
          },
        ],
      },
      {
        pageId: 'page-features',
        kind: 'VISIBLE_FEATURES',
        heading: zh ? '可见特性' : 'Visible features',
        blocks: [
          {
            blockId: 'feature-ports',
            type: 'FEATURE',
            claimStrength: 'HARD',
            text: zh ? '双 USB-C 接口' : 'Dual USB-C ports',
            evidenceBlockIds: [EVIDENCE_A],
          },
          {
            blockId: 'feature-display',
            type: 'FEATURE',
            claimStrength: 'HARD',
            text: zh ? '数显屏' : 'Digital display',
            evidenceBlockIds: [EVIDENCE_B],
          },
        ],
        imageSlots: [],
      },
      {
        pageId: 'page-evidence',
        kind: 'EVIDENCE_BOUNDARY',
        heading: zh ? '证据边界' : 'Evidence boundary',
        blocks: [
          {
            blockId: 'evidence-disclaimer',
            type: 'DISCLAIMER',
            claimStrength: 'SOFT',
            text: zh ? '仅陈述图像中可见的事实。' : 'Only facts visible in the imagery are stated.',
            evidenceBlockIds: [],
          },
        ],
        imageSlots: [],
      },
    ],
    pageCoverage: {
      additionalImagesObserved: 1,
      additionalImagesShown: 1,
      visibleFeaturesObserved: 2,
      visibleFeaturesShown: 2,
    },
    ...overrides,
  }
}

function specFixture(locale: 'zh-CN' | 'en-US', overrides: Record<string, unknown> = {}): ContentAssetBrochureSpec {
  const rest = specWithoutFingerprint(locale, overrides)
  return { ...rest, specFingerprint: computeContentAssetBrochureSpecFingerprint(rest as never) } as ContentAssetBrochureSpec
}

function copyFixture(locale: 'zh-CN' | 'en-US', overrides: Record<string, unknown> = {}): ContentAssetRegionalCopy {
  const zh = locale === 'zh-CN'
  return {
    schemaVersion: 'content-asset-regional-copy/1',
    locale,
    profileReviewStatus: 'APPROVED',
    inputFingerprint: sha('9'),
    semanticOutputFingerprint: sha(zh ? '2' : '3'),
    sourceProfileFingerprint: SOURCE_PROFILE_FINGERPRINT,
    regionProfileVersion: 'region/1',
    promptProfileVersion: 'prompt/1',
    modelProfileVersion: 'model/1',
    immutableFacts: IMMUTABLE_FACTS,
    title: { claimStrength: 'HARD', text: 'title', evidenceBlockIds: [EVIDENCE_A] },
    summary: { claimStrength: 'SOFT', text: 'summary', evidenceBlockIds: [] },
    visibleFeatures: [
      { claimStrength: 'HARD', text: 'dual USB-C', evidenceBlockIds: [EVIDENCE_A] },
      { claimStrength: 'HARD', text: 'display', evidenceBlockIds: [EVIDENCE_B] },
    ],
    disclaimer: { claimStrength: 'SOFT', text: 'disclaimer', evidenceBlockIds: [] },
    cta: { claimStrength: 'SOFT', text: 'cta', evidenceBlockIds: [] },
    ...overrides,
  } as ContentAssetRegionalCopy
}

describe('contentAssetBrochureSpecSchema', () => {
  it('accepts a valid LIGHT spec', () => {
    expect(() => contentAssetBrochureSpecSchema.parse(specFixture('zh-CN'))).not.toThrow()
    expect(() => contentAssetBrochureSpecSchema.parse(specFixture('en-US'))).not.toThrow()
  })

  it('rejects a specFingerprint that does not match the canonical content', () => {
    const spec = { ...specFixture('zh-CN'), specFingerprint: sha('f') }
    expect(() => contentAssetBrochureSpecSchema.parse(spec)).toThrow()
  })

  it('rejects a HARD claim block without evidence', () => {
    const rest = specWithoutFingerprint('zh-CN') as {
      pages: { blocks: { blockId: string; claimStrength: string; evidenceBlockIds: string[] }[] }[]
    }
    const featurePage = rest.pages.find(({ blocks }) => blocks.some(({ blockId }) => blockId === 'feature-ports'))!
    const block = featurePage.blocks.find(({ blockId }) => blockId === 'feature-ports')!
    block.evidenceBlockIds = []
    const spec = { ...rest, specFingerprint: computeContentAssetBrochureSpecFingerprint(rest as never) }
    expect(() => contentAssetBrochureSpecSchema.parse(spec)).toThrow(/hard claim requires evidence/u)
  })

  it('rejects fewer than 2 pages and more than 5 pages', () => {
    // Before this change the ceiling was 4 pages and this test asserted exactly that. The manual
    // now grows a PRODUCT_OVERVIEW gallery page and an ADDITIONAL_FEATURES continuation page when
    // evidence supports them (see composeContentAssetBrochureSpec), so the ceiling moved to 5 —
    // still enforced, just one page higher, and still rejecting a spec that piles on more than the
    // structural rules (unique middle kinds, ADDITIONAL_FEATURES following VISIBLE_FEATURES) allow.
    const tooFew = specWithoutFingerprint('zh-CN') as { pages: unknown[] }
    tooFew.pages = tooFew.pages.slice(0, 1)
    expect(() => contentAssetBrochureSpecSchema.parse({
      ...tooFew,
      specFingerprint: computeContentAssetBrochureSpecFingerprint(tooFew as never),
    })).toThrow()

    const tooMany = specWithoutFingerprint('zh-CN') as { pages: unknown[] }
    const middle = tooMany.pages[1]
    tooMany.pages = [tooMany.pages[0], middle, middle, middle, middle, middle, tooMany.pages[3]]
    expect(() => contentAssetBrochureSpecSchema.parse({
      ...tooMany,
      specFingerprint: computeContentAssetBrochureSpecFingerprint(tooMany as never),
    })).toThrow()
  })

  it('accepts exactly 5 pages when ADDITIONAL_FEATURES immediately follows VISIBLE_FEATURES', () => {
    const rest = specWithoutFingerprint('zh-CN') as {
      pages: { pageId: string; kind: string; heading: string; blocks: unknown[]; imageSlots: unknown[] }[]
    }
    const evidenceIndex = rest.pages.findIndex(({ kind }) => kind === 'EVIDENCE_BOUNDARY')
    rest.pages.splice(evidenceIndex, 0, {
      pageId: 'page-additional-features',
      kind: 'ADDITIONAL_FEATURES',
      heading: '更多特性',
      blocks: [{
        blockId: 'additional-feature-1',
        type: 'FEATURE',
        claimStrength: 'HARD',
        text: '快充协议',
        evidenceBlockIds: [EVIDENCE_A],
      }],
      imageSlots: [],
    })
    const spec = {
      ...rest,
      pageCoverage: { additionalImagesObserved: 1, additionalImagesShown: 1, visibleFeaturesObserved: 3, visibleFeaturesShown: 3 },
    }
    expect(() => contentAssetBrochureSpecSchema.parse({
      ...spec,
      specFingerprint: computeContentAssetBrochureSpecFingerprint(spec as never),
    })).not.toThrow()
  })

  it('rejects ADDITIONAL_FEATURES that does not immediately follow VISIBLE_FEATURES', () => {
    const rest = specWithoutFingerprint('zh-CN') as {
      pages: { pageId: string; kind: string; heading: string; blocks: unknown[]; imageSlots: unknown[] }[]
    }
    const coverIndex = rest.pages.findIndex(({ kind }) => kind === 'COVER')
    rest.pages.splice(coverIndex + 1, 0, {
      pageId: 'page-additional-features',
      kind: 'ADDITIONAL_FEATURES',
      heading: '更多特性',
      blocks: [{
        blockId: 'additional-feature-1',
        type: 'FEATURE',
        claimStrength: 'HARD',
        text: '快充协议',
        evidenceBlockIds: [EVIDENCE_A],
      }],
      imageSlots: [],
    })
    const spec = {
      ...rest,
      pageCoverage: { additionalImagesObserved: 1, additionalImagesShown: 1, visibleFeaturesObserved: 3, visibleFeaturesShown: 3 },
    }
    expect(() => contentAssetBrochureSpecSchema.parse({
      ...spec,
      specFingerprint: computeContentAssetBrochureSpecFingerprint(spec as never),
    })).toThrow(/ADDITIONAL_FEATURES must immediately follow VISIBLE_FEATURES/u)
  })

  it('rejects pageCoverage that drifts from the actual page content', () => {
    const rest = specWithoutFingerprint('zh-CN', {
      pageCoverage: { additionalImagesObserved: 1, additionalImagesShown: 1, visibleFeaturesObserved: 5, visibleFeaturesShown: 5 },
    })
    expect(() => contentAssetBrochureSpecSchema.parse({
      ...rest,
      specFingerprint: computeContentAssetBrochureSpecFingerprint(rest as never),
    })).toThrow(/does not match rendered FEATURE block count/u)
  })

  it('rejects pageCoverage where shown exceeds observed', () => {
    const rest = specWithoutFingerprint('zh-CN', {
      pageCoverage: { additionalImagesObserved: 0, additionalImagesShown: 1, visibleFeaturesObserved: 2, visibleFeaturesShown: 2 },
    })
    expect(() => contentAssetBrochureSpecSchema.parse({
      ...rest,
      specFingerprint: computeContentAssetBrochureSpecFingerprint(rest as never),
    })).toThrow(/shown cannot exceed observed/u)
  })

  it('requires the first page to be COVER and the last page to be EVIDENCE_BOUNDARY', () => {
    const reordered = specWithoutFingerprint('zh-CN') as { pages: unknown[] }
    const [cover, overview, features, evidence] = reordered.pages
    reordered.pages = [overview, cover, features, evidence]
    expect(() => contentAssetBrochureSpecSchema.parse({
      ...reordered,
      specFingerprint: computeContentAssetBrochureSpecFingerprint(reordered as never),
    })).toThrow()
  })

  it('rejects vendor payloads or prompt fields via strict schema', () => {
    const spec = specWithoutFingerprint('zh-CN') as Record<string, unknown>
    const withPrompt = { ...spec, prompt: 'make it pretty', vendorPayload: { provider: 'x' } }
    expect(() => contentAssetBrochureSpecSchema.parse({
      ...withPrompt,
      specFingerprint: computeContentAssetBrochureSpecFingerprint(withPrompt as never),
    })).toThrow()
  })

  it('rejects a slot candidate whose image sha256 is not listed in imageFingerprints', () => {
    const rest = specWithoutFingerprint('zh-CN') as {
      pages: { imageSlots: { slotId: string; candidates: { sha256: string }[] }[] }[]
    }
    const cover = rest.pages[0]!
    cover.imageSlots[0]!.candidates[0]!.sha256 = sha('e')
    expect(() => contentAssetBrochureSpecSchema.parse({
      ...rest,
      specFingerprint: computeContentAssetBrochureSpecFingerprint(rest as never),
    })).toThrow(/image fingerprint/u)
  })
})

describe('computeContentAssetBrochureSpecFingerprint', () => {
  it('is stable across object key ordering', () => {
    const rest = specWithoutFingerprint('zh-CN')
    const shuffled = Object.fromEntries(Object.entries(rest).reverse())
    expect(computeContentAssetBrochureSpecFingerprint(shuffled as never))
      .toBe(computeContentAssetBrochureSpecFingerprint(rest as never))
  })

  it('ignores a pre-existing specFingerprint field', () => {
    const rest = specWithoutFingerprint('zh-CN')
    const stamped = { ...rest, specFingerprint: sha('0') }
    expect(computeContentAssetBrochureSpecFingerprint(stamped as never))
      .toBe(computeContentAssetBrochureSpecFingerprint(rest as never))
  })
})

describe('contentAssetBrochurePairSchema', () => {
  it('accepts one zh-CN and one en-US spec with localized wording', () => {
    expect(() => contentAssetBrochurePairSchema.parse({
      schemaVersion: CONTENT_ASSET_BROCHURE_PAIR_SCHEMA_VERSION,
      specs: [specFixture('zh-CN'), specFixture('en-US')],
    })).not.toThrow()
  })

  it('rejects duplicate locales and a missing zh-CN spec', () => {
    expect(() => contentAssetBrochurePairSchema.parse({
      schemaVersion: CONTENT_ASSET_BROCHURE_PAIR_SCHEMA_VERSION,
      specs: [specFixture('zh-CN'), specFixture('zh-CN')],
    })).toThrow(/locale/u)
    expect(() => contentAssetBrochurePairSchema.parse({
      schemaVersion: CONTENT_ASSET_BROCHURE_PAIR_SCHEMA_VERSION,
      specs: [specFixture('en-US'), specFixture('en-US')],
    })).toThrow(/locale/u)
  })

  it('rejects cross-locale immutable fact drift', () => {
    const drifted = specFixture('en-US', {
      immutableFacts: [
        { factId: 'ports', value: '3x USB-C', evidenceBlockIds: [EVIDENCE_A] },
        { factId: 'capacity', value: '20000mAh', evidenceBlockIds: [EVIDENCE_A, EVIDENCE_B] },
      ],
    })
    expect(() => contentAssetBrochurePairSchema.parse({
      schemaVersion: CONTENT_ASSET_BROCHURE_PAIR_SCHEMA_VERSION,
      specs: [specFixture('zh-CN'), drifted],
    })).toThrow(/immutable fact drift/u)
  })

  it('rejects cross-locale source profile fingerprint drift', () => {
    const drifted = specFixture('en-US', { sourceProfileFingerprint: sha('7') })
    expect(() => contentAssetBrochurePairSchema.parse({
      schemaVersion: CONTENT_ASSET_BROCHURE_PAIR_SCHEMA_VERSION,
      specs: [specFixture('zh-CN'), drifted],
    })).toThrow(/source profile fingerprint/u)
  })
})

describe('validateContentAssetBrochurePair', () => {
  it('accepts a pair whose HARD claims cite RegionalCopy evidence', () => {
    const pair = validateContentAssetBrochurePair({
      specs: [specFixture('zh-CN'), specFixture('en-US')],
      copies: [copyFixture('zh-CN'), copyFixture('en-US')],
    })
    expect(pair.specs).toHaveLength(2)
  })

  it('rejects a HARD claim citing evidence absent from RegionalCopy', () => {
    const rest = specWithoutFingerprint('zh-CN') as {
      pages: { blocks: { blockId: string; evidenceBlockIds: string[] }[] }[]
    }
    for (const page of rest.pages) {
      for (const block of page.blocks) {
        if (block.blockId === 'feature-display') block.evidenceBlockIds = [ev('e')]
      }
    }
    const spec = { ...rest, specFingerprint: computeContentAssetBrochureSpecFingerprint(rest as never) } as ContentAssetBrochureSpec
    expect(() => validateContentAssetBrochurePair({
      specs: [spec, specFixture('en-US')],
      copies: [copyFixture('zh-CN'), copyFixture('en-US')],
    })).toThrow(/CONTENT_ASSET_BROCHURE_EVIDENCE_INVALID/u)
  })

  it('rejects a spec whose regionalCopyFingerprint does not match the copy', () => {
    const spec = specFixture('zh-CN', { regionalCopyFingerprint: sha('8') })
    expect(() => validateContentAssetBrochurePair({
      specs: [spec, specFixture('en-US')],
      copies: [copyFixture('zh-CN'), copyFixture('en-US')],
    })).toThrow(/CONTENT_ASSET_BROCHURE_COPY_FINGERPRINT_MISMATCH/u)
  })

  it('rejects immutable fact drift between spec and its own RegionalCopy', () => {
    const copy = copyFixture('zh-CN', {
      immutableFacts: [{ factId: 'ports', value: '2x USB-C', evidenceBlockIds: [EVIDENCE_A] }],
    })
    expect(() => validateContentAssetBrochurePair({
      specs: [specFixture('zh-CN'), specFixture('en-US')],
      copies: [copy, copyFixture('en-US')],
    })).toThrow(/CONTENT_ASSET_BROCHURE_FACT_DRIFT/u)
  })
})

describe('contentAssetBrochureManifestSchema', () => {
  it('accepts a manifest with both specs, html/pdf entries and image decisions', () => {
    const zhSpec = specFixture('zh-CN')
    const enSpec = specFixture('en-US')
    expect(() => contentAssetBrochureManifestSchema.parse({
      schemaVersion: CONTENT_ASSET_BROCHURE_MANIFEST_SCHEMA_VERSION,
      templateVersion: CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION,
      specs: [
        { locale: 'zh-CN', specFingerprint: zhSpec.specFingerprint, spec: zhSpec },
        { locale: 'en-US', specFingerprint: enSpec.specFingerprint, spec: enSpec },
      ],
      html: [
        { locale: 'zh-CN', path: 'out/brochure-zh-CN.html', sha256: sha('4') },
        { locale: 'en-US', path: 'out/brochure-en-US.html', sha256: sha('5') },
      ],
      pdf: [
        { locale: 'zh-CN', path: 'out/brochure-zh-CN.pdf', sha256: sha('6') },
        { locale: 'en-US', path: 'out/brochure-en-US.pdf', sha256: sha('7') },
      ],
      imageDecisions: [
        {
          locale: 'zh-CN',
          pageId: 'page-cover',
          slotId: 'slot-hero',
          selectedRole: 'UPLOADED',
          assetId: 'upl-hero',
          sha256: sha('d'),
          fallbackUsed: true,
        },
      ],
    })).not.toThrow()
  })

  it('rejects a manifest missing one locale', () => {
    const zhSpec = specFixture('zh-CN')
    expect(() => contentAssetBrochureManifestSchema.parse({
      schemaVersion: CONTENT_ASSET_BROCHURE_MANIFEST_SCHEMA_VERSION,
      templateVersion: CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION,
      specs: [
        { locale: 'zh-CN', specFingerprint: zhSpec.specFingerprint, spec: zhSpec },
        { locale: 'zh-CN', specFingerprint: zhSpec.specFingerprint, spec: zhSpec },
      ],
      html: [
        { locale: 'zh-CN', path: 'a.html', sha256: sha('4') },
        { locale: 'en-US', path: 'b.html', sha256: sha('5') },
      ],
      pdf: [
        { locale: 'zh-CN', path: 'a.pdf', sha256: sha('6') },
        { locale: 'en-US', path: 'b.pdf', sha256: sha('7') },
      ],
      imageDecisions: [],
    })).toThrow(/locale/u)
  })
})
