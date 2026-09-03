/**
 * Product Evidence V2 的 Web 边界模型。
 *
 * 这里不直接依赖 API/Prisma DTO：API 只需在页面入口把结果映射为这个只读模型，
 * 展示层即可保持对状态语义和证据来源的严格约束。
 */

export const PRODUCT_EVIDENCE_OUTCOMES = [
  'COMPLETE',
  'PARTIAL',
  'NEEDS_REVIEW',
  'NEEDS_OCR',
  'NEEDS_VISION',
  'UNUSABLE',
] as const

export type ProductEvidenceOutcome = (typeof PRODUCT_EVIDENCE_OUTCOMES)[number]
export type ProductEvidenceType = 'TEXT' | 'TABLE' | 'METADATA' | 'OCR' | 'VISION'
export type ProductEvidenceValueState = 'KNOWN' | 'UNKNOWN' | 'FAILED'

export interface ProductEvidenceSource {
  fileName: string
  archiveEntry?: string
  pageNumber?: number
  tableNumber?: number
  rowNumber?: number
  lineStart?: number
  lineEnd?: number
  paragraphNumber?: number
  sheetName?: string
  cellRange?: string
  slideNumber?: number
  startMs?: number
  endMs?: number
}

export interface ProductEvidenceObservation {
  state: ProductEvidenceValueState
  text?: string
}

export interface ProductEvidenceBlock {
  id: string
  evidenceType: ProductEvidenceType
  originalText?: string | ProductEvidenceObservation
  machineObservation?: ProductEvidenceObservation
  source: ProductEvidenceSource
  qualityFlags: readonly string[]
  previewUrl?: string
  /** 同一图片资产派生的各类块共享的分组键（assetSha256），供展示层把图与解读合成一张卡。 */
  assetKey?: string
}

/** 后端逐条给出的未能读取项；数量超过阈值时后端不再给明细，界面也不做汇总。 */
export interface ProductEvidenceUnreadableItem {
  name: string
  reason?: string
}

export interface ProductEvidenceViewModel {
  outcome: ProductEvidenceOutcome
  fileName?: string
  blocks: readonly ProductEvidenceBlock[]
  unreadableItems: readonly ProductEvidenceUnreadableItem[]
}

/** 未能读取项逐条展示的上限：超过这个数量就整体不展示，不改成汇总句。 */
export const PRODUCT_EVIDENCE_UNREADABLE_DISPLAY_LIMIT = 5

type ProductEvidenceJob = Readonly<{
  type: string
  result: unknown
}>

export type ProductEvidencePreviewContext = Readonly<{
  productId: string
  jobId: string
}>

export interface ProductEvidenceOutcomeCopy {
  label: string
  description: string
  className: string
}

/**
 * 用户可见文案：只说这份资料读到了什么，不暴露内部状态码，
 * 也不要求用户复核——产品口径是解析全程不需要人参与。
 */
export const PRODUCT_EVIDENCE_OUTCOME_COPY: Readonly<Record<ProductEvidenceOutcome, ProductEvidenceOutcomeCopy>> = {
  COMPLETE: {
    label: '已读取完整',
    description: '这份资料的内容已经全部读取。',
    className: 'border-success/30 bg-success-bg text-success',
  },
  PARTIAL: {
    label: '已读取主要内容',
    description: '这份资料的主要内容已经读取。',
    className: 'border-info/30 bg-info-bg text-info',
  },
  NEEDS_REVIEW: {
    label: '已读取主要内容',
    description: '这份资料的主要内容已经读取。',
    className: 'border-info/30 bg-info-bg text-info',
  },
  NEEDS_OCR: {
    label: '正在读取图片中的文字',
    description: '这份资料的内容主要在图片里，文字仍在读取。',
    className: 'border-info/30 bg-info-bg text-info',
  },
  NEEDS_VISION: {
    label: '正在读取图片内容',
    description: '这份资料以图片为主，图片内容仍在读取。',
    className: 'border-info/30 bg-info-bg text-info',
  },
  UNUSABLE: {
    label: '未读到内容',
    description: '这份资料没有读到可用内容，换一份资料再试。',
    className: 'border-danger/30 bg-danger/5 text-danger',
  },
}

export const PRODUCT_EVIDENCE_TYPE_LABEL: Readonly<Record<ProductEvidenceType, string>> = {
  TEXT: '文本',
  TABLE: '表格',
  METADATA: '图片',
  OCR: '图片文字',
  VISION: '图片内容',
}

/** 内部质量码 → 用户可见中文；未收录的码返回 undefined，由展示层隐藏，绝不回落成原始码。 */
const PRODUCT_EVIDENCE_QUALITY_LABEL: Readonly<Record<string, string>> = {
  PARTIAL_EXTRACTION: '内容可能不完整',
  TABLE_HEADER_INFERRED: '表头为自动推断',
  NO_TEXT_FOUND: '未检测到文本',
}

export function productEvidenceQualityLabel(flag: string): string | undefined {
  return PRODUCT_EVIDENCE_QUALITY_LABEL[flag]
}

/** Convert the canonical V2 result into the existing evidence panel's display-only model. */
export function productEvidenceFromJob(
  job: ProductEvidenceJob,
  fileName?: string,
  previewContext?: ProductEvidencePreviewContext,
): ProductEvidenceViewModel {
  const result = recordOrNull(job.result)
  const outcome = isProductEvidenceOutcome(result?.businessOutcome)
    ? result.businessOutcome
    : 'UNUSABLE'
  const rawBlocks = Array.isArray(result?.blocks) ? result.blocks : []
  const previewUrls = new Set<string>()
  const blocks = rawBlocks.flatMap((value) => mapEvidenceBlock(value, fileName, previewContext)).map((block) => {
    if (!block.previewUrl || previewUrls.has(block.previewUrl)) {
      if (!block.previewUrl) return block
      return { ...block, previewUrl: undefined }
    }
    previewUrls.add(block.previewUrl)
    return block
  })
  return {
    outcome,
    ...(fileName === undefined ? {} : { fileName }),
    blocks,
    unreadableItems: unreadableItemsFromResult(result?.unreadableItems),
  }
}

/**
 * 只在后端逐条给出明细时展示。后端因数量过多而不给明细时返回空数组，
 * 界面就完全不出现未读取痕迹——不如实的话不说，但不编汇总句。
 */
function unreadableItemsFromResult(value: unknown): readonly ProductEvidenceUnreadableItem[] {
  if (!Array.isArray(value) || value.length === 0) return []
  if (value.length > PRODUCT_EVIDENCE_UNREADABLE_DISPLAY_LIMIT) return []
  const items = value.flatMap((entry) => {
    const record = recordOrNull(entry)
    if (!record || typeof record.name !== 'string' || !record.name.trim()) return []
    return [{
      name: record.name,
      ...(typeof record.reason === 'string' && record.reason.trim() ? { reason: record.reason } : {}),
    }]
  })
  return items.length === value.length ? items : []
}

function mapEvidenceBlock(
  value: unknown,
  fileName?: string,
  previewContext?: ProductEvidencePreviewContext,
): ProductEvidenceBlock[] {
  const block = recordOrNull(value)
  if (!block || typeof block.sourceBlockId !== 'string' || typeof block.text !== 'string') return []
  const evidenceType = blockCategoryToType(block.category)
  if (evidenceType === undefined) return []
  if (isNonDisplayVisionField(block.method)) return []
  const source = sourceFromLocator(block.locator, fileName ?? '来源文件')
  const qualityFlags = block.quality === 'PARTIAL' ? ['PARTIAL_EXTRACTION'] : []
  const previewUrl = previewUrlForBlock(block.category, block.method, previewContext)
  const assetKey = ['ASSET_REFERENCE', 'OCR_TRANSCRIPT', 'MACHINE_VISUAL_OBSERVATION'].includes(String(block.category))
    ? assetKeyFromMethod(block.method)
    : undefined
  if (evidenceType === 'OCR' || evidenceType === 'VISION') {
    return [{
      id: block.sourceBlockId,
      evidenceType,
      machineObservation: { state: 'KNOWN', text: block.text },
      source,
      qualityFlags,
      ...(previewUrl === undefined ? {} : { previewUrl }),
      ...(assetKey === undefined ? {} : { assetKey }),
    }]
  }
  return [{
    id: block.sourceBlockId,
    evidenceType,
    originalText: block.text,
    source,
    qualityFlags,
    ...(previewUrl === undefined ? {} : { previewUrl }),
    ...(assetKey === undefined ? {} : { assetKey }),
  }]
}

function assetKeyFromMethod(method: unknown): string | undefined {
  if (typeof method !== 'string') return undefined
  return /(?:^|;)assetSha256=([a-f0-9]{64})(?:;|$)/u.exec(method)?.[1]
}

function previewUrlForBlock(
  category: unknown,
  method: unknown,
  context: ProductEvidencePreviewContext | undefined,
): string | undefined {
  if (!context || !['ASSET_REFERENCE', 'OCR_TRANSCRIPT', 'MACHINE_VISUAL_OBSERVATION'].includes(String(category))) return undefined
  if (typeof method !== 'string') return undefined
  const assetSha256 = assetKeyFromMethod(method)
  if (!assetSha256) return undefined
  return `/api/v1/products/${encodeURIComponent(context.productId)}/parse-jobs/${encodeURIComponent(context.jobId)}/evidence-assets/${assetSha256}/content`
}

/**
 * 视觉模型除了观察正文，还会返回纯定位性的技术文本（版面关系、锚点）
 * 与自陈的未知项。这些不是用户要看的资料内容，一律不进展示层。
 */
const NON_DISPLAY_VISION_FIELDS: ReadonlySet<string> = new Set(['layoutRelations', 'visualAnchors', 'unknowns'])

function isNonDisplayVisionField(method: unknown): boolean {
  if (typeof method !== 'string') return false
  const field = /(?:^|;)field=([A-Za-z]+)(?:;|$)/u.exec(method)?.[1]
  return field !== undefined && NON_DISPLAY_VISION_FIELDS.has(field)
}

function blockCategoryToType(category: unknown): ProductEvidenceType | undefined {
  if (category === 'EXTRACTED_TEXT') return 'TEXT'
  if (category === 'EXTRACTED_TABLE') return 'TABLE'
  if (category === 'OCR_TRANSCRIPT') return 'OCR'
  if (category === 'MACHINE_VISUAL_OBSERVATION') return 'VISION'
  if (category === 'ASSET_REFERENCE') return 'METADATA'
  return undefined
}

function sourceFromLocator(locator: unknown, fileName: string): ProductEvidenceSource {
  const value = recordOrNull(locator)
  if (!value) return { fileName }
  const direct = value.type === 'ARCHIVE_ENTRY' ? recordOrNull(value.locator) : value
  const archiveEntry = value.type === 'ARCHIVE_ENTRY' && typeof value.path === 'string' ? value.path : undefined
  if (!direct) return { fileName, ...(archiveEntry === undefined ? {} : { archiveEntry }) }
  return {
    fileName,
    ...(archiveEntry === undefined ? {} : { archiveEntry }),
    ...(direct.type === 'PAGE' && typeof direct.pageNumber === 'number' ? { pageNumber: direct.pageNumber } : {}),
    ...(direct.type === 'TABLE' && typeof direct.tableNumber === 'number' ? { tableNumber: direct.tableNumber } : {}),
    ...(direct.type === 'ROW' && typeof direct.rowNumber === 'number' ? { rowNumber: direct.rowNumber } : {}),
    ...(direct.type === 'TEXT' && typeof direct.lineStart === 'number' ? { lineStart: direct.lineStart } : {}),
    ...(direct.type === 'TEXT' && typeof direct.lineEnd === 'number' ? { lineEnd: direct.lineEnd } : {}),
    ...(direct.type === 'PARAGRAPH' && typeof direct.paragraphNumber === 'number' ? { paragraphNumber: direct.paragraphNumber } : {}),
    ...(direct.type === 'CELL' && typeof direct.sheetName === 'string' ? { sheetName: direct.sheetName } : {}),
    ...(direct.type === 'CELL' && typeof direct.cell === 'string' ? { cellRange: direct.cell } : {}),
    ...(direct.type === 'SLIDE' && typeof direct.slideNumber === 'number' ? { slideNumber: direct.slideNumber } : {}),
    ...(direct.type === 'TIME_RANGE' && typeof direct.startMs === 'number' ? { startMs: direct.startMs } : {}),
    ...(direct.type === 'TIME_RANGE' && typeof direct.endMs === 'number' ? { endMs: direct.endMs } : {}),
  }
}

function recordOrNull(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function isProductEvidenceOutcome(value: unknown): value is ProductEvidenceOutcome {
  return typeof value === 'string' && (PRODUCT_EVIDENCE_OUTCOMES as readonly string[]).includes(value)
}

/** Office 文档内部的媒体存放路径，对用户没有意义，只说明"这是文档里的一张图片"。 */
const OFFICE_MEDIA_PATH = /^(?:word|xl|ppt)\/media\//u

function formatArchiveEntry(archiveEntry: string): string {
  return OFFICE_MEDIA_PATH.test(archiveEntry) ? '文档内图片' : `压缩包内 ${archiveEntry}`
}

export function formatProductEvidenceSource(source: ProductEvidenceSource): string {
  const details = [
    source.archiveEntry ? formatArchiveEntry(source.archiveEntry) : undefined,
    source.pageNumber === undefined ? undefined : `第 ${source.pageNumber} 页`,
    source.tableNumber === undefined ? undefined : `第 ${source.tableNumber} 个表格`,
    source.rowNumber === undefined ? undefined : `第 ${source.rowNumber} 行`,
    source.lineStart === undefined ? undefined : `第 ${source.lineStart}${source.lineEnd === undefined || source.lineEnd === source.lineStart ? '' : `–${source.lineEnd}`} 行`,
    source.paragraphNumber === undefined ? undefined : `第 ${source.paragraphNumber} 段`,
    source.slideNumber === undefined ? undefined : `第 ${source.slideNumber} 张幻灯片`,
    source.sheetName ? `工作表 ${source.sheetName}` : undefined,
    source.cellRange ? `单元格 ${source.cellRange}` : undefined,
    source.startMs === undefined ? undefined : `起始 ${formatMilliseconds(source.startMs)}`,
    source.endMs === undefined ? undefined : `结束 ${formatMilliseconds(source.endMs)}`,
  ].filter((value): value is string => Boolean(value))

  return details.length > 0 ? `${source.fileName} · ${details.join(' · ')}` : source.fileName
}

function formatMilliseconds(milliseconds: number): string {
  const totalSeconds = Math.floor(milliseconds / 1_000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}
