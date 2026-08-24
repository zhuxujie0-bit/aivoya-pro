import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, test } from 'vitest'

import {
  computeContentAssetBrochureSpecFingerprint,
  contentAssetBrochureManifestSchema,
  type ContentAssetBrochureSpec,
  type ContentAssetRegionalCopy,
} from '@aivoya/contracts'

const onePixelPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

const sha = (letter: string) => letter.repeat(64)
const ev = (letter: string) => `visual:${letter.repeat(64)}`

const EVIDENCE_A = ev('a')
const EVIDENCE_B = ev('b')
const IMMUTABLE_FACTS = [
  { factId: 'capacity', value: '20000mAh', evidenceBlockIds: [EVIDENCE_A] },
  { factId: 'ports', value: '2x USB-C', evidenceBlockIds: [EVIDENCE_A, EVIDENCE_B] },
]

function specWithoutFingerprint(locale: 'zh-CN' | 'en-US') {
  const zh = locale === 'zh-CN'
  return {
    schemaVersion: 'content-asset-brochure-spec/1',
    templateVersion: 'content-asset-brochure-template-light/1',
    level: 'LIGHT',
    locale,
    sourceProfileFingerprint: sha('1'),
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
            altText: zh ? '产品主视图' : 'Hero view',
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
            text: zh ? '以下为产品各角度视图。' : 'Multiple product angles.',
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
        pageId: 'page-evidence',
        kind: 'EVIDENCE_BOUNDARY',
        heading: zh ? '证据边界' : 'Evidence boundary',
        blocks: [
          {
            blockId: 'evidence-disclaimer',
            type: 'DISCLAIMER',
            claimStrength: 'SOFT',
            text: zh ? '仅陈述图像中可见的事实。' : 'Only visible facts are stated.',
            evidenceBlockIds: [],
          },
        ],
        imageSlots: [],
      },
    ],
  }
}

function specFixture(locale: 'zh-CN' | 'en-US'): ContentAssetBrochureSpec {
  const rest = specWithoutFingerprint(locale)
  return { ...rest, specFingerprint: computeContentAssetBrochureSpecFingerprint(rest as never) } as ContentAssetBrochureSpec
}

function copyFixture(locale: 'zh-CN' | 'en-US'): ContentAssetRegionalCopy {
  const zh = locale === 'zh-CN'
  return {
    schemaVersion: 'content-asset-regional-copy/1',
    locale,
    profileReviewStatus: 'APPROVED',
    inputFingerprint: sha('9'),
    semanticOutputFingerprint: sha(zh ? '2' : '3'),
    sourceProfileFingerprint: sha('1'),
    regionProfileVersion: 'region/1',
    promptProfileVersion: 'prompt/1',
    modelProfileVersion: 'model/1',
    immutableFacts: IMMUTABLE_FACTS,
    title: { claimStrength: 'HARD', text: 'title', evidenceBlockIds: [EVIDENCE_A] },
    summary: { claimStrength: 'SOFT', text: 'summary', evidenceBlockIds: [] },
    visibleFeatures: [{ claimStrength: 'HARD', text: 'display', evidenceBlockIds: [EVIDENCE_B] }],
    disclaimer: { claimStrength: 'SOFT', text: 'disclaimer', evidenceBlockIds: [] },
    cta: { claimStrength: 'SOFT', text: 'cta', evidenceBlockIds: [] },
  }
}

async function writeFixture(directory: string): Promise<Record<string, string>> {
  const imagesDir = join(directory, 'images')
  await writeFile(join(directory, 'zh-spec.json'), JSON.stringify(specFixture('zh-CN')))
  await writeFile(join(directory, 'en-spec.json'), JSON.stringify(specFixture('en-US')))
  await writeFile(join(directory, 'zh-copy.json'), JSON.stringify(copyFixture('zh-CN')))
  await writeFile(join(directory, 'en-copy.json'), JSON.stringify(copyFixture('en-US')))
  await writeFile(join(directory, 'upl-hero.png'), onePixelPng)
  await writeFile(join(directory, 'upl-side.png'), onePixelPng)
  // gen-hero deliberately absent: the renderer must fall back to the uploaded image.
  await writeFile(join(directory, 'images.json'), JSON.stringify({
    'upl-hero': 'upl-hero.png',
    'upl-side': 'upl-side.png',
  }))
  return {
    zhSpecPath: join(directory, 'zh-spec.json'),
    enSpecPath: join(directory, 'en-spec.json'),
    zhCopyPath: join(directory, 'zh-copy.json'),
    enCopyPath: join(directory, 'en-copy.json'),
    imagesPath: join(directory, 'images.json'),
    imagesDir,
  }
}

test('real local Chromium writes readable %PDF- output for zh-CN and en-US', async () => {
  const { runBrochureRender } = await import('./content-asset-brochure-render.mjs')
  const directory = await mkdtemp(join(tmpdir(), 'aivoya-brochure-render-'))
  const paths = await writeFixture(directory)
  const out = join(directory, 'out')

  const result = await runBrochureRender({ ...paths, outputDirectory: out })

  const zhPdf = await readFile(join(out, 'brochure-zh-CN.pdf'))
  const enPdf = await readFile(join(out, 'brochure-en-US.pdf'))
  expect(zhPdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
  expect(enPdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
  expect(zhPdf.length).toBeGreaterThan(1_000)
  expect(enPdf.length).toBeGreaterThan(1_000)

  const manifest = contentAssetBrochureManifestSchema.parse(
    JSON.parse(await readFile(result.manifestPath, 'utf8')),
  )
  expect(manifest.specs.map(({ locale }) => locale).sort()).toEqual(['en-US', 'zh-CN'])
  expect(manifest.html.map(({ locale }) => locale).sort()).toEqual(['en-US', 'zh-CN'])
  expect(manifest.pdf.map(({ locale }) => locale).sort()).toEqual(['en-US', 'zh-CN'])
  expect(manifest.imageDecisions).toEqual(expect.arrayContaining([
    expect.objectContaining({ slotId: 'slot-hero', selectedRole: 'UPLOADED', fallbackUsed: true }),
    expect.objectContaining({ slotId: 'slot-side', selectedRole: 'UPLOADED', fallbackUsed: false }),
  ]))

  // Same input twice: byte-identical HTML snapshots and identical fingerprints.
  const out2 = join(directory, 'out2')
  const second = await runBrochureRender({ ...paths, outputDirectory: out2 })
  for (const locale of ['zh-CN', 'en-US']) {
    expect(await readFile(join(out2, `brochure-${locale}.html`)))
      .toEqual(await readFile(join(out, `brochure-${locale}.html`)))
  }
  const fingerprints = (entries: readonly { locale: string, sha256: string }[]) =>
    Object.fromEntries(entries.map(({ locale, sha256 }) => [locale, sha256]))
  expect(fingerprints(second.manifest.html)).toEqual(fingerprints(manifest.html))
}, 180_000)

test('pdf failure surfaces CONTENT_ASSET_BROCHURE_PDF_FAILED and keeps the HTML snapshots', async () => {
  const { runBrochureRender } = await import('./content-asset-brochure-render.mjs')
  const directory = await mkdtemp(join(tmpdir(), 'aivoya-brochure-pdf-fail-'))
  const paths = await writeFixture(directory)
  const out = join(directory, 'out')

  await expect(runBrochureRender({
    ...paths,
    outputDirectory: out,
    launchBrowser: () => Promise.reject(new Error('no chromium here')),
  })).rejects.toThrow(/CONTENT_ASSET_BROCHURE_PDF_FAILED/u)

  expect((await readFile(join(out, 'brochure-zh-CN.html'), 'utf8')).length).toBeGreaterThan(0)
  await expect(readFile(join(out, 'brochure-manifest.json'))).rejects.toThrow()
})

test('rejects a pair with cross-locale immutable fact drift before writing anything', async () => {
  const { runBrochureRender } = await import('./content-asset-brochure-render.mjs')
  const directory = await mkdtemp(join(tmpdir(), 'aivoya-brochure-drift-'))
  const paths = await writeFixture(directory)
  const drifted = specFixture('en-US') as unknown as Record<string, unknown>
  drifted.immutableFacts = [{ factId: 'capacity', value: '10000mAh', evidenceBlockIds: [EVIDENCE_A] }]
  const rest = { ...drifted }
  delete rest.specFingerprint
  drifted.specFingerprint = computeContentAssetBrochureSpecFingerprint(rest as never)
  await writeFile(paths.enSpecPath, JSON.stringify(drifted))

  await expect(runBrochureRender({ ...paths, outputDirectory: join(directory, 'out') }))
    .rejects.toThrow(/immutable fact drift/u)
})
