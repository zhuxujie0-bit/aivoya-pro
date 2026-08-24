import { createHash } from 'node:crypto'

import {
  CONTENT_ASSET_BROCHURE_MANIFEST_SCHEMA_VERSION,
  contentAssetBrochureManifestSchema,
  contentAssetBrochureSpecSchema,
  type ContentAssetBrochureBlock,
  type ContentAssetBrochureImageDecision,
  type ContentAssetBrochureImageSlot,
  type ContentAssetBrochureManifest,
  type ContentAssetBrochurePage,
  type ContentAssetBrochureSpec,
} from '@aivoya/contracts'

export type BrochureImageSources = ReadonlyMap<string, string>

export type BrochureRenderResult = Readonly<{
  html: string
  htmlFingerprint: string
  imageDecisions: readonly ContentAssetBrochureImageDecision[]
}>

export function renderContentAssetBrochureHtml(
  input: ContentAssetBrochureSpec,
  images: BrochureImageSources,
): BrochureRenderResult {
  const spec = contentAssetBrochureSpecSchema.parse(input)
  const decisions: ContentAssetBrochureImageDecision[] = []
  const pages = spec.pages.map((page) => renderPage(spec, page, images, decisions))
  const html = `<!doctype html>
<html lang="${escapeAttribute(spec.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(spec.pages[0]!.heading)}</title>
<style>
@page{size:A4;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{font-family:"Helvetica Neue","PingFang SC","Microsoft YaHei",Arial,sans-serif;color:#17201b;background:#ffffff}
.page{width:210mm;min-height:297mm;padding:18mm 16mm;margin:0 auto;page-break-after:always;break-after:page;display:flex;flex-direction:column;gap:5mm;background:#ffffff}
.page:last-child{page-break-after:auto;break-after:auto}
.page-cover{justify-content:center;border-top:6mm solid #1d2b24}
.page-kind{font-size:2.8mm;letter-spacing:.22em;color:#7d8b83;text-transform:uppercase;margin:0}
.page-heading{font-size:9mm;line-height:1.15;margin:0}
.page-evidence_boundary .page-heading{font-size:6mm}
.blocks{display:flex;flex-direction:column;gap:3mm;margin:0}
.block{margin:0;font-size:4mm;line-height:1.55}
.block-heading{font-size:6mm;line-height:1.2}
.block-feature{padding:2mm 3mm;border-left:1.2mm solid #1d2b24;background:#f4f6f3}
.block-cta{font-weight:700}
.block-disclaimer{font-size:3.2mm;color:#5a6660}
.claim-badge{display:inline-block;font-size:2.4mm;letter-spacing:.08em;border:.3mm solid #94a29a;padding:.4mm 1.2mm;margin-right:2mm;vertical-align:middle;color:#41504a}
.claim-hard{border-color:#1d2b24;color:#1d2b24}
.slots{display:grid;grid-template-columns:repeat(auto-fit,minmax(60mm,1fr));gap:4mm;margin:0}
.slot{margin:0}
.slot img{display:block;width:100%;max-height:110mm;object-fit:contain;background:#f4f6f3}
.slot figcaption{font-size:3mm;color:#5a6660;margin-top:1.5mm}
.page-footer{margin-top:auto;font-size:2.8mm;color:#7d8b83;display:flex;justify-content:space-between}
</style>
</head>
<body>
${pages.join('\n')}
</body>
</html>
`
  return {
    html,
    htmlFingerprint: sha256Hex(html),
    imageDecisions: decisions,
  }
}

export function buildContentAssetBrochureManifest(args: {
  readonly specs: readonly [ContentAssetBrochureSpec, ContentAssetBrochureSpec],
  readonly html: readonly { locale: 'zh-CN' | 'en-US', path: string, sha256: string }[],
  readonly pdf: readonly { locale: 'zh-CN' | 'en-US', path: string, sha256: string }[],
  readonly imageDecisions: readonly ContentAssetBrochureImageDecision[],
}): ContentAssetBrochureManifest {
  return contentAssetBrochureManifestSchema.parse({
    schemaVersion: CONTENT_ASSET_BROCHURE_MANIFEST_SCHEMA_VERSION,
    templateVersion: args.specs[0].templateVersion,
    specs: args.specs.map((spec) => ({
      locale: spec.locale,
      specFingerprint: spec.specFingerprint,
      spec,
    })),
    html: args.html,
    pdf: args.pdf,
    imageDecisions: args.imageDecisions,
  })
}

function renderPage(
  spec: ContentAssetBrochureSpec,
  page: ContentAssetBrochurePage,
  images: BrochureImageSources,
  decisions: ContentAssetBrochureImageDecision[],
): string {
  const blocks = page.blocks.map(renderBlock).join('\n')
  const slots = page.imageSlots
    .map((slot) => renderSlot(spec, page, slot, images, decisions))
    .join('\n')
  return `<section class="page page-${escapeAttribute(page.kind.toLowerCase())}" data-page-id="${escapeAttribute(page.pageId)}">
<p class="page-kind">${escapeAttribute(page.kind.replaceAll('_', ' '))}</p>
<h1 class="page-heading">${escapeHtml(page.heading)}</h1>
<div class="blocks">
${blocks}
</div>
${slots ? `<div class="slots">\n${slots}\n</div>` : ''}
<div class="page-footer"><span>${escapeAttribute(spec.templateVersion)}</span><span>${escapeAttribute(spec.locale)}</span></div>
</section>`
}

function renderBlock(block: ContentAssetBrochureBlock): string {
  const badge = `<span class="claim-badge claim-${block.claimStrength.toLowerCase()}">${block.claimStrength}</span>`
  const evidence = block.evidenceBlockIds.length > 0
    ? ` data-evidence="${escapeAttribute(block.evidenceBlockIds.join(' '))}"`
    : ''
  const content = `${badge}${escapeHtml(block.text)}`
  switch (block.type) {
    case 'HEADING':
      return `<h2 class="block block-heading" data-block-id="${escapeAttribute(block.blockId)}"${evidence}>${content}</h2>`
    case 'FEATURE':
      return `<p class="block block-feature" data-block-id="${escapeAttribute(block.blockId)}"${evidence}>${content}</p>`
    case 'CTA':
      return `<p class="block block-cta" data-block-id="${escapeAttribute(block.blockId)}"${evidence}>${content}</p>`
    case 'DISCLAIMER':
      return `<p class="block block-disclaimer" data-block-id="${escapeAttribute(block.blockId)}"${evidence}>${content}</p>`
    case 'PARAGRAPH':
      return `<p class="block block-paragraph" data-block-id="${escapeAttribute(block.blockId)}"${evidence}>${content}</p>`
  }
}

function renderSlot(
  spec: ContentAssetBrochureSpec,
  page: ContentAssetBrochurePage,
  slot: ContentAssetBrochureImageSlot,
  images: BrochureImageSources,
  decisions: ContentAssetBrochureImageDecision[],
): string {
  const generated = slot.candidates.find(({ role }) => role === 'GENERATED')
  const uploaded = slot.candidates.find(({ role }) => role === 'UPLOADED')
  const selected = generated && images.has(generated.assetId)
    ? { candidate: generated, fallbackUsed: false }
    : uploaded && images.has(uploaded.assetId)
      ? { candidate: uploaded, fallbackUsed: Boolean(generated) }
      : undefined
  if (!selected) {
    throw new Error(`CONTENT_ASSET_BROCHURE_IMAGE_UNRESOLVED: ${slot.slotId}`)
  }
  decisions.push({
    locale: spec.locale,
    pageId: page.pageId,
    slotId: slot.slotId,
    selectedRole: selected.candidate.role,
    assetId: selected.candidate.assetId,
    sha256: selected.candidate.sha256,
    fallbackUsed: selected.fallbackUsed,
  })
  return `<figure class="slot" data-slot-id="${escapeAttribute(slot.slotId)}" data-image-role="${escapeAttribute(selected.candidate.role)}">
<img src="${escapeAttribute(images.get(selected.candidate.assetId)!)}" alt="${escapeAttribute(slot.altText)}">
<figcaption>${escapeHtml(slot.altText)}</figcaption>
</figure>`
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function escapeHtml(value: unknown): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function escapeAttribute(value: unknown): string {
  return escapeHtml(value)
}
