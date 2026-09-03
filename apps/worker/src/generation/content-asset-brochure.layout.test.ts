import { describe, expect, it } from 'vitest'

import {
  CONTENT_ASSET_BROCHURE_TEMPLATE_TOLERANCE_FIELD_VERSION,
  computeContentAssetBrochureSpecFingerprint,
  type ContentAssetBrochureBlock,
  type ContentAssetBrochurePage,
  type ContentAssetBrochureSpec,
} from '@aivoya/contracts'

import { renderContentAssetBrochureHtml } from './content-asset-brochure.js'

// This suite targets the three "content-heavy均衡" layout upgrades to the tolerance-field
// design system: (1) featuresSheet auto-enlarges its image and re-centers its text column
// when a page is sparse (≤3 features, short summary); (2) a standalone boundarySheet gets a
// rule + oversized ghost product mark filling its lower half; (3) densitySheet switches from
// three cramped columns to two wider ones when there are ≤4 items. It asserts on literal
// class names and CSS declarations in the rendered HTML/stylesheet rather than re-deriving
// the renderer's logic, since the contract under test is "this class/rule is present in the
// output for this input shape."

const sha = (letter: string) => letter.repeat(64)
const ev = (letter: string) => `visual:${letter.repeat(64)}`
const EVIDENCE_A = ev('a')
const GENERATED_SRC = 'data:image/png;base64,Z2VuZXJhdGVk'

function heading(blockId: string, text: string): ContentAssetBrochureBlock {
  return { blockId, type: 'HEADING', claimStrength: 'HARD', text, evidenceBlockIds: [EVIDENCE_A] }
}
function paragraph(blockId: string, text: string): ContentAssetBrochureBlock {
  return { blockId, type: 'PARAGRAPH', claimStrength: 'SOFT', text, evidenceBlockIds: [] }
}
function feature(blockId: string, text: string): ContentAssetBrochureBlock {
  return { blockId, type: 'FEATURE', claimStrength: 'SOFT', text, evidenceBlockIds: [] }
}
function disclaimer(blockId: string, text: string): ContentAssetBrochureBlock {
  return { blockId, type: 'DISCLAIMER', claimStrength: 'SOFT', text, evidenceBlockIds: [] }
}

function buildSpec(args: {
  pages: ContentAssetBrochurePage[]
  pageCoverage: {
    additionalImagesObserved: number
    additionalImagesShown: number
    visibleFeaturesObserved: number
    visibleFeaturesShown: number
  }
  imageFingerprints?: string[]
}): ContentAssetBrochureSpec {
  const rest = {
    schemaVersion: 'content-asset-brochure-spec/1' as const,
    templateVersion: CONTENT_ASSET_BROCHURE_TEMPLATE_TOLERANCE_FIELD_VERSION,
    level: 'LIGHT' as const,
    locale: 'zh-CN' as const,
    sourceProfileFingerprint: sha('1'),
    regionalCopyFingerprint: sha('2'),
    imageFingerprints: args.imageFingerprints ?? [],
    immutableFacts: [],
    pages: args.pages,
    pageCoverage: args.pageCoverage,
  }
  return { ...rest, specFingerprint: computeContentAssetBrochureSpecFingerprint(rest as never) } as ContentAssetBrochureSpec
}

describe('featuresSheet: sparse-page auto-enlarge (≤3 features, short summary)', () => {
  function featuresSpec(featureCount: number): ContentAssetBrochureSpec {
    const features = Array.from({ length: featureCount }, (_unused, index) => feature(`f${index}`, `特性 ${index + 1} 描述`))
    return buildSpec({
      imageFingerprints: [sha('c')],
      pages: [
        { pageId: 'p-cover', kind: 'COVER', heading: '防水手电筒', blocks: [heading('cover-h', '高亮手电筒')], imageSlots: [] },
        {
          pageId: 'p-features',
          kind: 'VISIBLE_FEATURES',
          heading: '核心特性',
          blocks: [paragraph('sum', '实测续航超过 8 小时。'), ...features],
          imageSlots: [
            { slotId: 'shot-1', altText: '产品细节图', candidates: [{ role: 'GENERATED', assetId: 'gen-1', sha256: sha('c') }] },
          ],
        },
        { pageId: 'p-evidence', kind: 'EVIDENCE_BOUNDARY', heading: '证据边界', blocks: [disclaimer('d1', '仅陈述图像中可见的事实。')], imageSlots: [] },
      ],
      pageCoverage: {
        additionalImagesObserved: 0,
        additionalImagesShown: 0,
        visibleFeaturesObserved: featureCount,
        visibleFeaturesShown: featureCount,
      },
    })
  }

  it('renders the taller hero crop and re-centered text column for a 3-feature single-image page', () => {
    const { html } = renderContentAssetBrochureHtml(featuresSpec(3), new Map([['gen-1', GENERATED_SRC]]))

    // Left column shifts down (text top) — from the default 36mm to the balanced 70mm.
    expect(html).toContain('<div class="l col-l balanced" style="height:244mm;overflow:hidden">')
    expect(html).toContain('.col-l.balanced{top:70mm}')

    // Right column's single hero image gets the taller crop (图高 88mm → 150mm).
    expect(html).toMatch(/<img class="tall taller" src="[^"]+" alt="产品细节图">/u)
    expect(html).toContain('.shot img.tall.taller{height:150mm')
  })

  it('does not enlarge the page once feature count crosses the ≤3 sparse threshold', () => {
    const { html } = renderContentAssetBrochureHtml(featuresSpec(4), new Map([['gen-1', GENERATED_SRC]]))

    expect(html).not.toContain('col-l balanced')
    expect(html).not.toContain('tall taller')
    expect(html).toMatch(/<img class="tall" src="[^"]+" alt="产品细节图">/u)
  })
})

describe('boundarySheet: ghost-text fill for a standalone evidence-boundary page', () => {
  // PRODUCT_OVERVIEW (not VISIBLE_FEATURES/ADDITIONAL_FEATURES) precedes EVIDENCE_BOUNDARY,
  // so the merge pass in renderContentAssetBrochureHtml cannot fold it into a features/density
  // decl band — it must render through the standalone boundarySheet() path.
  const spec = buildSpec({
    pages: [
      { pageId: 'p-cover', kind: 'COVER', heading: '手电筒手册', blocks: [heading('cover-h', '手电筒手册')], imageSlots: [] },
      {
        pageId: 'p-features',
        kind: 'VISIBLE_FEATURES',
        heading: '核心特性',
        blocks: [feature('f1', 'IP68 防水'), feature('f2', '磁吸底座')],
        imageSlots: [],
      },
      {
        pageId: 'p-overview',
        kind: 'PRODUCT_OVERVIEW',
        heading: '更多细节',
        blocks: [paragraph('lead', '以下为实拍角度补充。')],
        imageSlots: [],
      },
      {
        pageId: 'p-evidence',
        kind: 'EVIDENCE_BOUNDARY',
        heading: '证据边界',
        blocks: [disclaimer('d1', '仅陈述图像中可见的事实。'), paragraph('note', '未测试内容不作宣称。')],
        imageSlots: [],
      },
    ],
    pageCoverage: { additionalImagesObserved: 0, additionalImagesShown: 0, visibleFeaturesObserved: 2, visibleFeaturesShown: 2 },
  })
  const { html } = renderContentAssetBrochureHtml(spec, new Map())

  it('keeps the evidence-boundary page as its own sheet (not merged into a preceding page)', () => {
    expect(html).toContain('<section class="sheet" data-page-id="p-evidence" data-page-kind="EVIDENCE_BOUNDARY">')
    // Exactly one sheet renders as this page id — no fold into p-features' or p-overview's body.
    expect([...html.matchAll(/data-page-id="p-evidence"/gu)]).toHaveLength(1)
  })

  it('fills the lower half with a rule and an oversized ghost product mark (幽灵字)', () => {
    expect(html).toContain('<div class="l bound-rule"></div>')
    expect(html).toContain('<div class="l bound-ghost">手电筒手册</div>')
    expect(html).toContain('.bound-rule{left:20mm;top:186mm;width:170mm;height:.4mm;background:var(--rule)}')
    expect(html).toContain("font-size:60pt;font-weight:700;color:var(--rule);")
  })
})

describe('densitySheet: two-column layout for sparse additional-features pages', () => {
  function densitySpec(additionalFeatureCount: number): ContentAssetBrochureSpec {
    const additional = Array.from({ length: additionalFeatureCount }, (_unused, index) => feature(`af${index}`, `观察项 ${index + 1}`))
    return buildSpec({
      pages: [
        { pageId: 'p-cover', kind: 'COVER', heading: '手电筒手册', blocks: [heading('cover-h', '手电筒手册')], imageSlots: [] },
        { pageId: 'p-features', kind: 'VISIBLE_FEATURES', heading: '核心特性', blocks: [feature('f1', 'IP68 防水')], imageSlots: [] },
        { pageId: 'p-additional', kind: 'ADDITIONAL_FEATURES', heading: '更多观察项', blocks: additional, imageSlots: [] },
        { pageId: 'p-evidence', kind: 'EVIDENCE_BOUNDARY', heading: '证据边界', blocks: [disclaimer('d1', '仅陈述图像中可见的事实。')], imageSlots: [] },
      ],
      pageCoverage: {
        additionalImagesObserved: 0,
        additionalImagesShown: 0,
        visibleFeaturesObserved: 1 + additionalFeatureCount,
        visibleFeaturesShown: 1 + additionalFeatureCount,
      },
    })
  }

  it('switches to two 82mm columns at x=20mm/108mm when there are ≤4 items', () => {
    // 4 items here: the ADDITIONAL_FEATURES page itself carries 4 features. Below the ≤2
    // fold-into-parent threshold it would vanish entirely, so 4 is the smallest count that
    // still renders its own densitySheet while also being ≤4 (the two-column threshold).
    const { html } = renderContentAssetBrochureHtml(densitySpec(4), new Map())

    expect(html).toContain('<div class="gcol wide" style="left:0mm">')
    expect(html).toContain('<div class="gcol wide" style="left:88mm">')
    expect(html).toContain('<div class="item roomy" data-block-id="af0">')
    expect(html).toContain('.gcol.wide{width:82mm}')
    expect(html).toContain('.item.roomy .v{font-size:10pt;line-height:1.7}')
  })

  it('keeps the three-column 59mm layout once item count crosses the ≤4 threshold', () => {
    const { html } = renderContentAssetBrochureHtml(densitySpec(5), new Map())

    expect(html).toContain('<div class="gcol" style="left:0mm">')
    expect(html).toContain('<div class="gcol" style="left:59mm">')
    expect(html).toContain('<div class="gcol" style="left:118mm">')
    expect(html).not.toContain('gcol wide')
    expect(html).toContain('<div class="item" data-block-id="af0">')
    expect(html).not.toContain('item roomy')
  })
})
