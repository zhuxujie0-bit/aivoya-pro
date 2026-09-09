import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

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

// ── "Tolerance field" design system, ported from the approved brochure build in
// data/产品手册/outputs/brochure-build (see templates/TEMPLATE-SPECS.md for the mm-grid
// derivation from the A-01/A-02/A-07/A-09 industry references). Layer stack per sheet:
//   L0 paper → L1 chrome (header/footer) → L2 images → L3 scrim → L4 copy → L5 marks
// Everything is absolutely positioned; sheet height is fixed with overflow clipped, so
// content can never push a page onto a sixth sheet.

// Fonts ship inside the repo (OFL-licensed, apps/worker/assets/fonts) and are inlined as
// base64 so the rendered HTML artifact needs no filesystem paths at PDF time or download
// time. Loaded lazily once per process; a missing file degrades to the system font stack.
const FONT_DIR = new URL('../../assets/fonts/', import.meta.url)
let fontFaceCss: string | undefined

function loadFontFaces(): string {
  if (fontFaceCss !== undefined) return fontFaceCss
  const face = (family: string, file: string, weight: number): string => {
    try {
      const data = readFileSync(fileURLToPath(new URL(file, FONT_DIR))).toString('base64')
      return `@font-face{font-family:'${family}';src:url(data:font/ttf;base64,${data});font-weight:${weight}}`
    } catch {
      return ''
    }
  }
  fontFaceCss = [
    face('PlexMono', 'IBMPlexMono-Regular.ttf', 400),
    face('PlexMono', 'IBMPlexMono-Bold.ttf', 700),
    face('Instrument', 'InstrumentSans-Regular.ttf', 400),
    face('Instrument', 'InstrumentSans-Bold.ttf', 700),
  ].join('\n')
  return fontFaceCss
}

const DESIGN_CSS = `
@page{size:A4;margin:0}
*{margin:0;padding:0;box-sizing:border-box}
:root{
  --paper:#F7F6F2; --ink:#16181C; --grey:#93938C; --rule:#D9D7CF; --mark:#B23A1F;
  --scrim:rgba(22,24,28,.82);
}
body{background:#555}
.sheet{position:relative;width:210mm;height:297mm;overflow:hidden;background:var(--paper);
  color:var(--ink);font-family:'PlexMono','SF Mono','PingFang SC','Microsoft YaHei',monospace;
  -webkit-font-smoothing:antialiased;page-break-after:always;break-after:page}
.sheet:last-child{page-break-after:auto;break-after:auto}
.l{position:absolute}
img.l{object-fit:cover}

/* L1 chrome: repeated verbatim on every inner page */
.hdr{left:0;top:0;width:210mm;height:22mm;background:var(--paper)}
.hdr .t{position:absolute;left:20mm;top:8.2mm;font-size:11pt;font-weight:700;letter-spacing:.3em}
.hdr .brand{color:var(--ink);letter-spacing:.08em}
.hdr .t .a{color:var(--mark)}
.rule{left:0;top:22mm;width:210mm;height:1.2mm;background:var(--mark)}
.ftr{left:20mm;top:280mm;width:170mm;font-size:5.6pt;letter-spacing:.18em;color:var(--grey)}
.ftr .r{position:absolute;right:0;top:0}
.ftr.on-dark{color:rgba(247,246,242,.72)}

/* Template ① banded overlay */
.band-main{left:0;top:23.2mm;width:210mm;height:121.4mm}
.band-sub{left:0;top:144.6mm;width:210mm;height:152.4mm}
.band-sub.short{height:96mm}
/* Evidence images are often technical drawings — never crop them; letterbox on paper tone. */
img.doc{object-fit:contain;background:#EDECE7}
.scrim{left:0;top:155mm;width:177mm;background:var(--scrim)}
.scrim-rule{left:0;width:177mm;height:5mm;background:var(--mark)}
.copy{left:20mm;width:145mm}
.copy h2{font-size:20pt;font-weight:700;color:var(--paper);line-height:1.18;letter-spacing:.01em}
.copy p{margin-top:8mm;font-family:'Instrument','PingFang SC',sans-serif;font-size:10.5pt;
  color:rgba(247,246,242,.94);line-height:1.62}
.strip{left:20mm;top:248mm;width:170mm}
.strip .shot{position:absolute;top:0;width:82mm}
.strip .shot img{width:82mm;height:26mm;object-fit:cover;display:block}

/* Cover */
.cover-img{left:0;top:0;width:210mm;height:232mm}
.cover-band{left:0;top:232mm;width:210mm;height:65mm;background:var(--paper)}
.cover-t{left:20mm;top:246mm;width:170mm;font-size:21pt;font-weight:700;letter-spacing:.02em;line-height:1.25}
.cover-s{left:20mm;top:266mm;width:170mm;font-family:'Instrument','PingFang SC',sans-serif;font-size:10pt;color:var(--grey);line-height:1.5}
.cover-k{left:20mm;top:238mm;font-size:6pt;letter-spacing:.26em;color:var(--mark)}
.cover-disc{left:20mm;top:281mm;width:170mm;font-family:'Instrument','PingFang SC',sans-serif;font-size:6pt;line-height:1.4;color:var(--grey)}

/* Template ② two-column proof page */
.col-l{left:20mm;top:36mm;width:88mm}
/* Sparse variant: ≤3 features and a short summary leave the top-anchored column looking
   half-empty against a full-height right column, so the text block re-centers lower. */
.col-l.balanced{top:70mm}
.col-l h2{font-size:14pt;font-weight:700;line-height:1.3;letter-spacing:.01em}
.col-l p{margin-top:6.2mm;font-family:'Instrument','PingFang SC',sans-serif;font-size:9.2pt;line-height:1.65;color:#3A3C40}
.col-l ul{margin-top:9mm;list-style:none}
.col-l li{font-size:8pt;line-height:1.6;padding-left:5mm;position:relative;margin-bottom:3mm;color:#3A3C40;font-family:'Instrument','PingFang SC',sans-serif}
.col-l li::before{content:"»";position:absolute;left:0;color:var(--mark);font-family:'PlexMono',monospace}
.col-r{left:121mm;top:36mm;width:69mm}
.shot{position:relative;width:69mm;margin-bottom:6mm}
.shot img{width:69mm;height:38mm;object-fit:cover;display:block}
.shot img.tall{height:88mm}
/* Sparse-page companion to .tall: same 69mm width, taller crop so a single hero image
   carries more of the page when the left column has little copy to balance it. */
.shot img.tall.taller{height:150mm;object-fit:cover}
.shot span{display:block;text-align:center;font-size:6.2pt;letter-spacing:.14em;color:var(--grey);margin-top:1.8mm}

/* Template ③ spec-density page (corner marks + three-column items) */
.corner{width:6mm;height:6mm;border:.15mm solid var(--rule)}
.c1{left:16mm;top:16mm;border-right:0;border-bottom:0}
.c2{left:188mm;top:16mm;border-left:0;border-bottom:0}
.c3{left:16mm;top:275mm;border-right:0;border-top:0}
.c4{left:188mm;top:275mm;border-left:0;border-top:0}
.slug{font-size:6pt;letter-spacing:.18em;color:var(--grey)}
.spec-t{left:20mm;top:33mm;font-size:9.5pt;font-weight:700;letter-spacing:.34em}
.spec-s{left:20mm;top:39.5mm;font-size:6.5pt;letter-spacing:.14em;color:var(--grey)}
.grid{left:20mm;top:57mm;width:170mm}
.gcol{position:absolute;top:0;width:52mm}
/* Density-page sparse variant: ≤4 items in 3 columns leaves each column holding one or two
   lonely rows. Two wider columns (x=20mm/108mm within the page, i.e. 0/88mm inside .grid)
   read as intentionally spacious rather than empty. */
.gcol.wide{width:82mm}
.rowlab{font-size:5.6pt;letter-spacing:.2em;color:var(--grey);padding-bottom:1.6mm;
  border-bottom:.15mm solid var(--rule);margin-bottom:2.4mm}
.item{margin-bottom:4.6mm}
.item .n{font-size:5.4pt;color:var(--grey);letter-spacing:.14em}
.item .v{font-size:8.2pt;font-weight:700;margin-top:.7mm;line-height:1.4;font-family:'Instrument','PingFang SC',sans-serif}
.item.roomy{margin-bottom:7.2mm}
.item.roomy .v{font-size:10pt;line-height:1.7}
.decl{left:20mm;top:238mm;width:170mm;padding-top:3.6mm;border-top:.3mm solid var(--ink)}
.decl .en{font-family:'Instrument','PingFang SC',sans-serif;font-size:7.4pt;line-height:1.62}
.decl .en b{color:var(--mark);font-weight:700}

/* Closing / boundary page */
.bound-t{left:20mm;top:120mm;width:170mm;font-size:9.5pt;font-weight:700;letter-spacing:.34em}
.bound-b{left:20mm;top:132mm;width:150mm;font-family:'Instrument','PingFang SC',sans-serif;
  font-size:8.6pt;line-height:1.7;color:#3A3C40}
/* Standalone boundary sheet (not folded into a features/density host) is otherwise a few
   lines of text over a blank lower half. A hairline rule plus an oversized, low-contrast
   product mark reads as an intentional industrial-sample watermark, not empty space. */
.bound-rule{left:20mm;top:186mm;width:170mm;height:.4mm;background:var(--rule)}
.bound-ghost{left:20mm;top:196mm;width:170mm;font-size:60pt;font-weight:700;color:var(--rule);
  line-height:1.05;letter-spacing:-.01em;overflow:hidden}
`

export function renderContentAssetBrochureHtml(
  input: ContentAssetBrochureSpec,
  images: BrochureImageSources,
  options: Readonly<{ conceptualVisuals?: boolean }> = {},
): BrochureRenderResult {
  const spec = contentAssetBrochureSpecSchema.parse(input)
  const decisions: ContentAssetBrochureImageDecision[] = []
  const productMark = footerMark(spec)
  // Merge pass: short trailing pages would otherwise print mostly blank. A small
  // ADDITIONAL_FEATURES page (≤2 items) folds into the preceding features list, and the
  // EVIDENCE_BOUNDARY declaration folds into the fixed decl band (y=238mm) of a preceding
  // features/density sheet. Absolute mm coordinates make both merges safe: the target areas
  // are empty by construction on those templates.
  const merged: Array<{ page: ContentAssetBrochurePage, extraFeatures: ContentAssetBrochureBlock[], boundary?: ContentAssetBrochurePage }> = []
  for (const page of spec.pages) {
    const previous = merged[merged.length - 1]
    const mergeableHost = previous
      && (previous.page.kind === 'VISIBLE_FEATURES' || previous.page.kind === 'ADDITIONAL_FEATURES')
    if (page.kind === 'ADDITIONAL_FEATURES' && mergeableHost
      && previous.page.kind === 'VISIBLE_FEATURES'
      && page.blocks.filter(({ type }) => type === 'FEATURE').length <= 2) {
      previous.extraFeatures.push(...page.blocks.filter(({ type }) => type === 'FEATURE'))
      continue
    }
    if (page.kind === 'EVIDENCE_BOUNDARY' && mergeableHost && !previous.boundary) {
      previous.boundary = page
      continue
    }
    merged.push({ page, extraFeatures: [] })
  }
  const total = merged.length
  const sheets = merged.map((entry, index) =>
    renderSheet(spec, entry.page, images, decisions, {
      index, total, productMark, extraFeatures: entry.extraFeatures,
      ...(options.conceptualVisuals ? { conceptualVisuals: true } : {}),
      ...(entry.boundary ? { boundary: entry.boundary } : {}),
    }))
  const html = `<!doctype html>
<html lang="${escapeAttribute(spec.locale)}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(spec.pages[0]!.heading)}</title>
<style>
${loadFontFaces()}
${DESIGN_CSS}
</style>
</head>
<body>
${sheets.join('\n')}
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

type SheetContext = Readonly<{
  index: number
  total: number
  productMark: string
  conceptualVisuals?: boolean
  extraFeatures?: readonly ContentAssetBrochureBlock[]
  boundary?: ContentAssetBrochurePage
}>

function renderSheet(
  spec: ContentAssetBrochureSpec,
  page: ContentAssetBrochurePage,
  images: BrochureImageSources,
  decisions: ContentAssetBrochureImageDecision[],
  context: SheetContext,
): string {
  const body = sheetBody(spec, page, images, decisions, context)
  return `<section class="sheet" data-page-id="${escapeAttribute(page.pageId)}" data-page-kind="${escapeAttribute(page.kind)}">
${body}
</section>`
}

function sheetBody(
  spec: ContentAssetBrochureSpec,
  page: ContentAssetBrochurePage,
  images: BrochureImageSources,
  decisions: ContentAssetBrochureImageDecision[],
  context: SheetContext,
): string {
  switch (page.kind) {
    case 'COVER': return coverSheet(spec, page, images, decisions, context)
    case 'PRODUCT_OVERVIEW': return overviewSheet(spec, page, images, decisions, context)
    case 'VISIBLE_FEATURES': return featuresSheet(spec, page, images, decisions, context)
    case 'ADDITIONAL_FEATURES': return densitySheet(page, context)
    case 'EVIDENCE_BOUNDARY': return boundarySheet(page, context)
  }
}

/** Cover: full-bleed hero to 232mm, paper band below with kicker/title/subtitle. */
function coverSheet(
  spec: ContentAssetBrochureSpec,
  page: ContentAssetBrochurePage,
  images: BrochureImageSources,
  decisions: ContentAssetBrochureImageDecision[],
  context: SheetContext,
): string {
  const hero = page.imageSlots[0]
  const heroImg = hero ? resolveSlot(spec, page, hero, images, decisions) : undefined
  const title = blockText(page, 'HEADING') ?? page.heading
  const subtitle = blockText(page, 'CTA') ?? ''
  return `${heroImg ? `<img class="l cover-img" src="${escapeAttribute(heroImg.src)}" alt="${escapeAttribute(hero!.altText)}">` : '<div class="l cover-img" style="background:#2A2C31"></div>'}
<div class="l cover-band"></div>
<div class="l cover-k">PRODUCT BROCHURE · ${pageNumber(context)}</div>
<div class="l cover-t">${escapeHtml(title)}</div>
${subtitle ? `<div class="l cover-s">${escapeHtml(subtitle)}</div>` : ''}${
  context.conceptualVisuals
    ? `\n<div class="l cover-disc">${escapeHtml(conceptualVisualNotice(spec.locale))}</div>`
    : ''}`
}

/**
 * 纯文字资料模式下封面图由模型按知识生成，观感与实拍难以区分。生成对话框里已经声明了
 * 这一点，但客户手里只有这份 PDF——声明必须跟着交付物走，否则手册正文那句"只含制造商
 * 声明、未附第三方认证"就被一张看起来像实拍的图推翻了。
 */
function conceptualVisualNotice(locale: string): string {
  return locale.startsWith('zh')
    ? '本手册中的产品图为 AI 概念视觉，依据资料文字生成，不代表产品实拍、认证或已核验外观。'
    : 'Product images in this brochure are AI conceptual visuals generated from the supplied text. They do not represent product photography, certification, or verified appearance.'
}

/**
 * Template ① banded overlay for the multi-view gallery. Slots 1–2 fill the two full-bleed
 * bands; slots 3–4 (when present) sit as a small strip below the accent rule so every
 * admitted photo the spec placed is actually shown.
 */
function overviewSheet(
  spec: ContentAssetBrochureSpec,
  page: ContentAssetBrochurePage,
  images: BrochureImageSources,
  decisions: ContentAssetBrochureImageDecision[],
  context: SheetContext,
): string {
  const resolved = page.imageSlots.map((slot) => resolveSlot(spec, page, slot, images, decisions))
  const [main, sub, ...rest] = resolved
  const lead = blockText(page, 'PARAGRAPH') ?? ''
  const strip = rest.slice(0, 2).map((shot, i) =>
    `<div class="shot" style="left:${i * 88}mm"><img class="doc" src="${escapeAttribute(shot.src)}" alt="${escapeAttribute(shot.altText)}"></div>`).join('')
  return `${main ? `<img class="l band-main doc" src="${escapeAttribute(main.src)}" alt="${escapeAttribute(main.altText)}">` : '<div class="l band-main" style="background:#6b7280"></div>'}
${sub ? `<img class="l band-sub doc${rest.length > 0 ? ' short' : ''}" src="${escapeAttribute(sub.src)}" alt="${escapeAttribute(sub.altText)}">` : '<div class="l band-sub" style="background:#4b5563"></div>'}
<div class="l scrim" style="height:78mm"></div>
<div class="l scrim-rule" style="top:233mm"></div>
<div class="l copy" style="top:166mm;height:60mm;overflow:hidden">
  <h2>${escapeHtml(page.heading)}</h2>
  ${lead ? `<p>${escapeHtml(lead)}</p>` : ''}
</div>
${strip ? `<div class="l strip">${strip}</div>` : ''}
${chrome('OVERVIEW', context)}`
}

// A features sheet has no headless-render pass to measure real overflow, so "no summary
// overflow" is approximated at spec time: short summaries won't fill the left column even
// with a heading + up to 3 bullets, which is exactly the case that otherwise leaves the
// bottom half of the page blank. This threshold is a deliberate approximation, not a layout
// measurement — see the design-system note at the top of this file.
const FEATURES_SUMMARY_SPARSE_THRESHOLD = 160

/** Template ② two-column proof page: heading/summary/» feature list left, image right. */
function featuresSheet(
  spec: ContentAssetBrochureSpec,
  page: ContentAssetBrochurePage,
  images: BrochureImageSources,
  decisions: ContentAssetBrochureImageDecision[],
  context: SheetContext,
): string {
  const resolved = page.imageSlots.map((slot) => resolveSlot(spec, page, slot, images, decisions))
  const summary = blockText(page, 'PARAGRAPH') ?? ''
  const features = [...page.blocks.filter((block) => block.type === 'FEATURE'), ...(context.extraFeatures ?? [])]
  const isSparse = features.length <= 3 && summary.length <= FEATURES_SUMMARY_SPARSE_THRESHOLD
  const bullets = features.map((feature) =>
    `<li data-block-id="${escapeAttribute(feature.blockId)}"${evidenceAttribute(feature)}>${escapeHtml(feature.text)}</li>`).join('')
  const shots = resolved.map((shot, index) => `<div class="shot">
    <img${resolved.length === 1 ? (isSparse ? ' class="tall taller"' : ' class="tall"') : ''} src="${escapeAttribute(shot.src)}" alt="${escapeAttribute(shot.altText)}">
    ${index === 0 ? `<span>${escapeHtml(shot.altText)}</span>` : ''}</div>`).join('')
  return `${chrome('FEATURES', context)}
<div class="l col-l${isSparse ? ' balanced' : ''}" style="height:244mm;overflow:hidden">
  <h2>${escapeHtml(page.heading)}</h2>
  ${summary ? `<p>${escapeHtml(summary)}</p>` : ''}
  ${bullets ? `<ul>${bullets}</ul>` : ''}
</div>
<div class="l col-r" style="height:244mm;overflow:hidden">${shots}</div>
${boundaryBand(context)}`
}

/** Folded EVIDENCE_BOUNDARY: rendered into the fixed decl band of the hosting sheet. */
function boundaryBand(context: SheetContext): string {
  if (!context.boundary) return ''
  const disclaimer = blockText(context.boundary, 'DISCLAIMER') ?? ''
  const note = blockText(context.boundary, 'PARAGRAPH')
  return `<div class="l decl" data-page-id="${escapeAttribute(context.boundary.pageId)}"><div class="en"><b>${escapeHtml(context.boundary.heading)}</b> — ${escapeHtml(disclaimer)}${note ? ` ${escapeHtml(note)}` : ''}</div></div>`
}

/**
 * Template ③ skeleton: corner marks, tracked title, feature items in two or three columns.
 * Three columns of one or two lonely rows each reads as empty; ≤4 items switch to two wider
 * columns (x=20mm/108mm) with larger item type so the same content fills more of the grid.
 */
function densitySheet(page: ContentAssetBrochurePage, context: SheetContext): string {
  const features = page.blocks.filter((block) => block.type === 'FEATURE')
  const isSparse = features.length <= 4
  const columnCount = isSparse ? 2 : 3
  const columnStep = isSparse ? 88 : 59
  const perColumn = Math.ceil(features.length / columnCount) || 1
  const columns = Array.from({ length: columnCount }, (_, column) => column).map((column) => {
    const slice = features.slice(column * perColumn, (column + 1) * perColumn)
    if (slice.length === 0) return ''
    const items = slice.map((feature, row) => {
      const ordinal = String(column * perColumn + row + 1).padStart(2, '0')
      return `<div class="item${isSparse ? ' roomy' : ''}" data-block-id="${escapeAttribute(feature.blockId)}"${evidenceAttribute(feature)}>
        <div class="n">[${ordinal}]</div><div class="v">${escapeHtml(feature.text)}</div></div>`
    }).join('')
    return `<div class="gcol${isSparse ? ' wide' : ''}" style="left:${column * columnStep}mm"><div class="rowlab">${column === 0 ? 'OBSERVED' : ''}&nbsp;</div>${items}</div>`
  }).join('')
  return `${cornerMarks()}
<div class="l slug" style="left:25mm;top:17.6mm">ADDITIONAL FEATURES / OBSERVED</div>
<div class="l slug" style="left:25mm;top:17.6mm;width:160mm;text-align:right">${pageNumber(context)}</div>
<div class="l spec-t">${escapeHtml(page.heading)}</div>
<div class="l spec-s">EVERY LINE BELOW IS OBSERVED FROM SUPPLIED MATERIAL — NOTHING IS INFERRED</div>
<div class="l grid">${columns}</div>
${boundaryBand(context)}
<div class="l ftr">${escapeHtml(context.productMark)}<span class="r">${pageNumber(context)}</span></div>`
}

/**
 * Evidence-boundary closing sheet: corner marks and the disclaimer as a declaration.
 * When this page survives the merge pass as its own sheet (e.g. the preceding page is a
 * COVER/PRODUCT_OVERVIEW that can't host the folded decl band), the text block alone leaves
 * the lower half blank. A rule plus an oversized, low-contrast product mark below it fills
 * that space as a page-furniture watermark — no new information, just print weight.
 */
function boundarySheet(page: ContentAssetBrochurePage, context: SheetContext): string {
  const disclaimer = blockText(page, 'DISCLAIMER') ?? ''
  const note = blockText(page, 'PARAGRAPH')
  return `${cornerMarks()}
<div class="l slug" style="left:25mm;top:17.6mm">EVIDENCE BOUNDARY</div>
<div class="l slug" style="left:25mm;top:17.6mm;width:160mm;text-align:right">${pageNumber(context)}</div>
<div class="l bound-t">${escapeHtml(page.heading)}</div>
<div class="l bound-b">${escapeHtml(disclaimer)}${note ? `<br><br>${escapeHtml(note)}` : ''}</div>
<div class="l bound-rule"></div>
<div class="l bound-ghost">${escapeHtml(context.productMark.toUpperCase())}</div>
<div class="l decl"><div class="en"><b>${escapeHtml(context.productMark)}</b></div></div>
<div class="l ftr">${escapeHtml(context.productMark)}<span class="r">${pageNumber(context)}</span></div>`
}

function chrome(accent: string, context: SheetContext): string {
  return `<div class="l hdr"><div class="t"><span class="brand">PRODUCT</span> <span class="a">${escapeHtml(accent)}</span></div></div>
<div class="l rule"></div>
<div class="l ftr"${accent === 'OVERVIEW' ? ' class="l ftr on-dark"' : ''}>${escapeHtml(context.productMark)}<span class="r">${pageNumber(context)}</span></div>`
}

function cornerMarks(): string {
  return `<div class="l corner c1"></div><div class="l corner c2"></div>
<div class="l corner c3"></div><div class="l corner c4"></div>`
}

function pageNumber(context: SheetContext): string {
  return `${String(context.index + 1).padStart(2, '0')} / ${String(context.total).padStart(2, '0')}`
}

function footerMark(spec: ContentAssetBrochureSpec): string {
  const title = spec.pages[0]?.heading ?? 'PRODUCT'
  return title.length > 28 ? `${title.slice(0, 27)}…` : title
}

function blockText(page: ContentAssetBrochurePage, type: ContentAssetBrochureBlock['type']): string | undefined {
  return page.blocks.find((block) => block.type === type)?.text
}

function evidenceAttribute(block: ContentAssetBrochureBlock): string {
  return block.evidenceBlockIds.length > 0
    ? ` data-evidence="${escapeAttribute(block.evidenceBlockIds.join(' '))}"`
    : ''
}

function resolveSlot(
  spec: ContentAssetBrochureSpec,
  page: ContentAssetBrochurePage,
  slot: ContentAssetBrochureImageSlot,
  images: BrochureImageSources,
  decisions: ContentAssetBrochureImageDecision[],
): Readonly<{ src: string, altText: string }> {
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
  return { src: images.get(selected.candidate.assetId)!, altText: slot.altText }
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
