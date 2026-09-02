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
  pageNumber?: number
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
}

export interface ProductEvidenceViewModel {
  outcome: ProductEvidenceOutcome
  fileName?: string
  blocks: readonly ProductEvidenceBlock[]
  qualityFlags: readonly string[]
}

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

export function formatProductEvidenceSource(source: ProductEvidenceSource): string {
  const details = [
    source.pageNumber === undefined ? undefined : `第 ${source.pageNumber} 页`,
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

