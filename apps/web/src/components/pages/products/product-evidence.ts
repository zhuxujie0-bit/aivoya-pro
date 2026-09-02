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
}

export interface ProductEvidenceViewModel {
  outcome: ProductEvidenceOutcome
  fileName?: string
  blocks: readonly ProductEvidenceBlock[]
  qualityFlags: readonly string[]
}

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

export const PRODUCT_EVIDENCE_OUTCOME_COPY: Readonly<Record<ProductEvidenceOutcome, ProductEvidenceOutcomeCopy>> = {
  COMPLETE: {
    label: '资料证据完整',
    description: '基础资料已形成可查看的硬证据链。',
    className: 'border-success/30 bg-success-bg text-success',
  },
  PARTIAL: {
    label: '资料证据部分完整',
    description: '部分证据已提取，其余内容仍可能缺失。',
    className: 'border-warning/30 bg-warning-bg text-warning',
  },
  NEEDS_REVIEW: {
    label: '需要人工复核',
    description: '提取结果存在质量标记，使用前请人工核验。',
    className: 'border-warning/30 bg-warning-bg text-warning',
  },
  NEEDS_OCR: {
    label: '需要 OCR 提取',
    description: '当前资料含有需要 OCR 才能读取的内容。',
    className: 'border-info/30 bg-info-bg text-info',
  },
  NEEDS_VISION: {
    label: '需要视觉提取',
    description: '当前资料含有需要视觉模型进一步观察的内容。',
    className: 'border-info/30 bg-info-bg text-info',
  },
  UNUSABLE: {
    label: '资料不可用',
    description: '当前文件未形成可使用的证据，请更换或重新上传资料。',
    className: 'border-danger/30 bg-danger/5 text-danger',
  },
}

export const PRODUCT_EVIDENCE_TYPE_LABEL: Readonly<Record<ProductEvidenceType, string>> = {
  TEXT: '文本',
  TABLE: '表格',
  METADATA: '元数据',
  OCR: 'OCR',
  VISION: '视觉',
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
  const qualityFlags = blocks.flatMap(({ qualityFlags: flags }) => flags)
  return {
    outcome,
    ...(fileName === undefined ? {} : { fileName }),
    blocks,
    qualityFlags: [...new Set(qualityFlags)],
  }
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
  const source = sourceFromLocator(block.locator, fileName ?? '来源文件')
  const qualityFlags = block.quality === 'PARTIAL' ? ['PARTIAL_EXTRACTION'] : []
  const previewUrl = previewUrlForBlock(block.category, block.method, previewContext)
  if (evidenceType === 'OCR' || evidenceType === 'VISION') {
    return [{
      id: block.sourceBlockId,
      evidenceType,
      machineObservation: { state: 'KNOWN', text: block.text },
      source,
      qualityFlags,
      ...(previewUrl === undefined ? {} : { previewUrl }),
    }]
  }
  return [{
    id: block.sourceBlockId,
    evidenceType,
    originalText: block.text,
    source,
    qualityFlags,
    ...(previewUrl === undefined ? {} : { previewUrl }),
  }]
}

function previewUrlForBlock(
  category: unknown,
  method: unknown,
  context: ProductEvidencePreviewContext | undefined,
): string | undefined {
  if (!context || !['ASSET_REFERENCE', 'OCR_TRANSCRIPT', 'MACHINE_VISUAL_OBSERVATION'].includes(String(category))) return undefined
  if (typeof method !== 'string') return undefined
  const assetSha256 = /(?:^|;)assetSha256=([a-f0-9]{64})(?:;|$)/u.exec(method)?.[1]
  if (!assetSha256) return undefined
  return `/api/v1/products/${encodeURIComponent(context.productId)}/parse-jobs/${encodeURIComponent(context.jobId)}/evidence-assets/${assetSha256}/content`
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

export function formatProductEvidenceSource(source: ProductEvidenceSource): string {
  const details = [
    source.archiveEntry ? `压缩包内 ${source.archiveEntry}` : undefined,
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
