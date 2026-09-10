import { readFile } from 'node:fs/promises'

import { describe, expect, it } from 'vitest'

import {
  CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION,
  computeContentAssetBrochureSpecFingerprint,
  contentAssetBrochureManifestSchema,
  type ContentAssetBrochureSpec,
} from '@aivoya/contracts'

import {
  buildContentAssetBrochureManifest,
  renderContentAssetBrochureHtml,
} from './content-asset-brochure.js'

const sha = (letter: string) => letter.repeat(64)
const ev = (letter: string) => `visual:${letter.repeat(64)}`

const EVIDENCE_A = ev('a')
const EVIDENCE_B = ev('b')

function specWithoutFingerprint(locale: 'zh-CN' | 'en-US', heading = '便携储能电源') {
  return {
    schemaVersion: 'content-asset-brochure-spec/1',
    templateVersion: CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION,
    level: 'LIGHT',
    locale,
    sourceProfileFingerprint: sha('1'),
    regionalCopyFingerprint: sha('2'),
    imageFingerprints: [sha('c'), sha('d')],
    immutableFacts: [{ factId: 'capacity', value: '20000mAh', evidenceBlockIds: [EVIDENCE_A] }],
    pages: [
      {
        pageId: 'page-cover',
        kind: 'COVER',
        heading,
        blocks: [
          {
            blockId: 'cover-title',
            type: 'HEADING',
            claimStrength: 'HARD',
            text: '20000mAh 双 USB-C 便携电源',
            evidenceBlockIds: [EVIDENCE_A],
          },
          {
            blockId: 'cover-cta',
            type: 'CTA',
            claimStrength: 'SOFT',
            text: '联系获取报价',
            evidenceBlockIds: [],
          },
        ],
        imageSlots: [
          {
            slotId: 'slot-hero',
            altText: '产品主视图',
            candidates: [
              { role: 'GENERATED', assetId: 'gen-hero', sha256: sha('c') },
              { role: 'UPLOADED', assetId: 'upl-hero', sha256: sha('d') },
            ],
          },
        ],
      },
      {
        pageId: 'page-features',
        kind: 'VISIBLE_FEATURES',
        heading: '可见特性',
        blocks: [
          {
            blockId: 'feature-display',
            type: 'FEATURE',
            claimStrength: 'HARD',
            text: '数显屏',
            evidenceBlockIds: [EVIDENCE_B],
          },
        ],
        imageSlots: [],
      },
      {
        pageId: 'page-evidence',
        kind: 'EVIDENCE_BOUNDARY',
        heading: '证据边界',
        blocks: [
          {
            blockId: 'evidence-disclaimer',
            type: 'DISCLAIMER',
            claimStrength: 'SOFT',
            text: '仅陈述图像中可见的事实。',
            evidenceBlockIds: [],
          },
        ],
        imageSlots: [],
      },
    ],
    pageCoverage: {
      additionalImagesObserved: 0,
      additionalImagesShown: 0,
      visibleFeaturesObserved: 1,
      visibleFeaturesShown: 1,
    },
  }
}

function specFixture(locale: 'zh-CN' | 'en-US', heading?: string): ContentAssetBrochureSpec {
  const rest = specWithoutFingerprint(locale, heading)
  return { ...rest, specFingerprint: computeContentAssetBrochureSpecFingerprint(rest as never) } as ContentAssetBrochureSpec
}

const GENERATED_SRC = 'data:image/png;base64,Z2VuZXJhdGVk'
const UPLOADED_SRC = 'data:image/png;base64,dXBsb2FkZWQ='

describe('renderContentAssetBrochureHtml', () => {
  it('prints the conceptual-visual notice on the cover in text-grounded mode', () => {
    // 手册正文声明「只含制造商声明、未附第三方认证」，配图却是按文字生成、观感接近实拍的
    // 概念图。声明只出现在生成对话框里，客户手上的 PDF 一个字都没有。
    const zh = renderContentAssetBrochureHtml(
      specFixture('zh-CN'), new Map([['gen-hero', GENERATED_SRC]]), { conceptualVisuals: true },
    )
    expect(zh.html).toContain('AI 概念视觉')
    expect(zh.html).toContain('不代表产品实拍、认证或已核验外观')

    const en = renderContentAssetBrochureHtml(
      specFixture('en-US'), new Map([['gen-hero', GENERATED_SRC]]), { conceptualVisuals: true },
    )
    expect(en.html).toContain('AI conceptual visuals')
    expect(en.html).not.toContain('AI 概念视觉')
  })

  it('stays silent when the customer supplied real reference photos', () => {
    const { html } = renderContentAssetBrochureHtml(
      specFixture('zh-CN'), new Map([['gen-hero', GENERATED_SRC]]),
    )
    expect(html).not.toContain('概念视觉')
    // 样式表里始终有这条规则，判据是那个 div 有没有被渲染出来。
    expect(html).not.toContain('class="l cover-disc"')
  })

  it('renders exactly the spec pages with no undefined/null leakage', () => {
    const spec = specFixture('zh-CN')
    const { html } = renderContentAssetBrochureHtml(spec, new Map([['gen-hero', GENERATED_SRC]]))

    const pageIds = [...html.matchAll(/data-page-id="([^"]+)"/gu)].map((match) => match[1])
    expect(pageIds).toEqual(spec.pages.map(({ pageId }) => pageId))
    expect(html).toContain('lang="zh-CN"')
    expect(html).toContain('便携储能电源')
    expect(html).toContain('20000mAh 双 USB-C 便携电源')
    expect(html).toContain('证据边界')
    expect(html).not.toContain('undefined')
    expect(html).not.toContain('null')
  })

  it('is deterministic: same input twice yields byte-identical HTML and identical fingerprints', () => {
    const spec = specFixture('zh-CN')
    const images = new Map([['gen-hero', GENERATED_SRC]])
    const first = renderContentAssetBrochureHtml(spec, images)
    const second = renderContentAssetBrochureHtml(spec, images)
    expect(second.html).toBe(first.html)
    expect(second.htmlFingerprint).toBe(first.htmlFingerprint)
    expect(second.htmlFingerprint).toMatch(/^[a-f0-9]{64}$/u)
  })

  it('prefers the approved generated image when resolvable', () => {
    const spec = specFixture('zh-CN')
    const { html, imageDecisions } = renderContentAssetBrochureHtml(spec, new Map([
      ['gen-hero', GENERATED_SRC],
      ['upl-hero', UPLOADED_SRC],
    ]))
    expect(html).toContain(GENERATED_SRC)
    expect(html).not.toContain(UPLOADED_SRC)
    expect(imageDecisions).toEqual([expect.objectContaining({
      slotId: 'slot-hero',
      selectedRole: 'GENERATED',
      assetId: 'gen-hero',
      fallbackUsed: false,
    })])
  })

  it('falls back to the uploaded image when the generated image is absent', () => {
    const spec = specFixture('zh-CN')
    const { html, imageDecisions } = renderContentAssetBrochureHtml(spec, new Map([['upl-hero', UPLOADED_SRC]]))
    expect(html).toContain(UPLOADED_SRC)
    expect(html).not.toContain(GENERATED_SRC)
    expect(imageDecisions).toEqual([expect.objectContaining({
      slotId: 'slot-hero',
      selectedRole: 'UPLOADED',
      assetId: 'upl-hero',
      sha256: sha('d'),
      fallbackUsed: true,
    })])
  })

  it('throws when no image candidate is resolvable', () => {
    const spec = specFixture('zh-CN')
    expect(() => renderContentAssetBrochureHtml(spec, new Map()))
      .toThrow(/CONTENT_ASSET_BROCHURE_IMAGE_UNRESOLVED/u)
  })

  it('escapes text and attribute content', () => {
    const spec = specFixture('zh-CN', '<img src=x onerror=alert(1)> "注入"')
    const { html } = renderContentAssetBrochureHtml(spec, new Map([['gen-hero', GENERATED_SRC]]))
    expect(html).not.toContain('<img src=x onerror=alert(1)>')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('applies A4 print CSS with one page-break per spec page', () => {
    const spec = specFixture('en-US')
    const { html } = renderContentAssetBrochureHtml(spec, new Map([['gen-hero', GENERATED_SRC]]))
    expect(html).toContain('@page')
    expect(html).toContain('A4')
    expect(html).toContain('lang="en-US"')
  })
})

describe('buildContentAssetBrochureManifest', () => {
  it('builds a schema-valid manifest with specs, html/pdf fingerprints and image decisions', () => {
    const zhSpec = specFixture('zh-CN')
    const enSpec = specFixture('en-US')
    const images = new Map([['upl-hero', UPLOADED_SRC]])
    const zhRender = renderContentAssetBrochureHtml(zhSpec, images)
    const enRender = renderContentAssetBrochureHtml(enSpec, images)

    const manifest = buildContentAssetBrochureManifest({
      specs: [zhSpec, enSpec],
      html: [
        { locale: 'zh-CN', path: 'out/brochure-zh-CN.html', sha256: zhRender.htmlFingerprint },
        { locale: 'en-US', path: 'out/brochure-en-US.html', sha256: enRender.htmlFingerprint },
      ],
      pdf: [
        { locale: 'zh-CN', path: 'out/brochure-zh-CN.pdf', sha256: sha('6') },
        { locale: 'en-US', path: 'out/brochure-en-US.pdf', sha256: sha('7') },
      ],
      imageDecisions: [...zhRender.imageDecisions, ...enRender.imageDecisions],
    })

    expect(() => contentAssetBrochureManifestSchema.parse(manifest)).not.toThrow()
    expect(manifest.templateVersion).toBe(CONTENT_ASSET_BROCHURE_TEMPLATE_LIGHT_VERSION)
    expect(manifest.specs.map(({ locale }) => locale).sort()).toEqual(['en-US', 'zh-CN'])
    expect(manifest.imageDecisions).toHaveLength(2)
    expect(manifest.imageDecisions.every(({ fallbackUsed }) => fallbackUsed)).toBe(true)
  })
})

describe('model/provider boundary', () => {
  it('renderer module never references a model, provider or network call', async () => {
    const source = await readFile(new URL('./content-asset-brochure.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/provider-sdk|openai|minimax|deepseek|\bfetch\s*\(|prompt/iu)
  })
})
